import { Injectable, Provider, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { map, Observable } from 'rxjs';
import {
  CommandBus,
  CommandHandler,
  CqrsModule,
  EventBus,
  EventsHandler,
  ICommandHandler,
  IEventHandler,
  IQueryHandler,
  ofType,
  QueryBus,
  QueryHandler,
  Saga,
} from '../../src/index.js';

class ShipOrderCommand {
  constructor(public readonly orderId: string) {}
}

class GetOrderQuery {
  constructor(public readonly orderId: string) {}
}

class OrderPaidEvent {
  constructor(public readonly orderId: string) {}
}

const shipped: string[] = [];
const notified: string[] = [];

@CommandHandler(ShipOrderCommand)
class ShipOrderHandler implements ICommandHandler<ShipOrderCommand> {
  async execute({ orderId }: ShipOrderCommand) {
    shipped.push(orderId);
  }
}

@QueryHandler(GetOrderQuery)
class GetOrderHandler implements IQueryHandler<GetOrderQuery> {
  async execute({ orderId }: GetOrderQuery) {
    return { orderId };
  }
}

@EventsHandler(OrderPaidEvent)
class OrderPaidHandler implements IEventHandler<OrderPaidEvent> {
  handle({ orderId }: OrderPaidEvent) {
    notified.push(orderId);
  }
}

@Injectable()
class OrderSagas {
  @Saga()
  shipPaidOrders = (events$: Observable<any>) =>
    events$.pipe(
      ofType(OrderPaidEvent),
      map(({ orderId }) => new ShipOrderCommand(orderId)),
    );
}

const classes: Type[] = [
  ShipOrderHandler,
  GetOrderHandler,
  OrderPaidHandler,
  OrderSagas,
];

const table = classes.map((type) => [type.name, type] as const);

describe('Handlers and sagas of custom providers', () => {
  beforeEach(() => {
    shipped.length = 0;
    notified.length = 0;
  });

  async function expectAllToRun(providers: Provider[], overridden?: Type) {
    const builder = Test.createTestingModule({
      imports: [CqrsModule.forRoot()],
      providers,
    });
    if (overridden) {
      builder.overrideProvider(overridden).useValue(new overridden());
    }
    const moduleRef = await builder.compile();
    await moduleRef.init();

    await moduleRef.get(CommandBus).execute(new ShipOrderCommand('1'));
    const order = await moduleRef.get(QueryBus).execute(new GetOrderQuery('1'));
    moduleRef.get(EventBus).publish(new OrderPaidEvent('2'));

    expect(order).toEqual({ orderId: '1' });
    expect(notified).toEqual(['2']);
    // Order 1 is shipped by the command above, and order 2 by the saga.
    await vi.waitFor(() => expect(shipped).toEqual(['1', '2']));

    await moduleRef.close();
  }

  it.each(table)('should register a factory provider of %s', (_, type) =>
    expectAllToRun([
      ...classes.filter((other) => other !== type),
      { provide: type, useFactory: () => new type() },
    ]),
  );

  it.each(table)('should register a value provider of %s', (_, type) =>
    expectAllToRun([
      ...classes.filter((other) => other !== type),
      { provide: type, useValue: new type() },
    ]),
  );

  it.each(table)('should register an instance that overrides %s', (_, type) =>
    expectAllToRun(classes, type),
  );
});
