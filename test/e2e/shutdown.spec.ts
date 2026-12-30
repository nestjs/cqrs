import { BeforeApplicationShutdown, Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { map, Observable } from 'rxjs';
import {
  AggregateRoot,
  CommandHandler,
  CqrsModule,
  EventBus,
  EventPublisher,
  EventsHandler,
  ICommandHandler,
  IEvent,
  IEventHandler,
  ofType,
  Publishable,
  Saga,
} from '../../src/index.js';

class OrderPlacedEvent implements IEvent {
  constructor(public readonly orderId: string) {}
}

class ShipOrderCommand {
  constructor(public readonly orderId: string) {}
}

class Order extends AggregateRoot {
  place(orderId: string) {
    this.apply(new OrderPlacedEvent(orderId));
  }
}

@Publishable()
class PublishableOrder extends Order {}

@EventsHandler(OrderPlacedEvent)
class OrderPlacedHandler implements IEventHandler<OrderPlacedEvent> {
  readonly handled: string[] = [];

  handle(event: OrderPlacedEvent) {
    this.handled.push(event.orderId);
  }
}

@CommandHandler(ShipOrderCommand)
class ShipOrderHandler implements ICommandHandler<ShipOrderCommand> {
  readonly shipped: string[] = [];

  async execute(command: ShipOrderCommand) {
    this.shipped.push(command.orderId);
  }
}

@Injectable()
class OrderSagas {
  @Saga()
  orderPlaced = (events$: Observable<IEvent>) =>
    events$.pipe(
      ofType(OrderPlacedEvent),
      map((event) => new ShipOrderCommand(event.orderId)),
    );
}

@Injectable()
class PendingOrders implements BeforeApplicationShutdown {
  constructor(private readonly publisher: EventPublisher) {}

  beforeApplicationShutdown() {
    this.commit(this.publisher.mergeObjectContext(new Order()), 'merged');
    this.commit(new PublishableOrder(), 'publishable');
  }

  private commit(order: Order, orderId: string) {
    order.place(orderId);
    order.commit();
  }
}

describe('Application shutdown', () => {
  it('handles the events published while the application finishes its work', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [CqrsModule.forRoot()],
      providers: [
        OrderPlacedHandler,
        ShipOrderHandler,
        OrderSagas,
        PendingOrders,
      ],
    }).compile();
    await moduleRef.init();
    await moduleRef.close();

    expect(moduleRef.get(OrderPlacedHandler).handled).toEqual([
      'merged',
      'publishable',
    ]);
    expect(moduleRef.get(ShipOrderHandler).shipped).toEqual([
      'merged',
      'publishable',
    ]);
  });

  it('stops handling events once the application is closed', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [CqrsModule.forRoot()],
      providers: [OrderPlacedHandler],
    }).compile();
    await moduleRef.init();
    const eventBus = moduleRef.get(EventBus);
    await moduleRef.close();

    eventBus.publish(new OrderPlacedEvent('late'));

    expect(moduleRef.get(OrderPlacedHandler).handled).toEqual([]);
  });
});
