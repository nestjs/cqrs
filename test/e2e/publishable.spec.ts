import { Test } from '@nestjs/testing';
import {
  AggregateRoot,
  CqrsModule,
  EventsHandler,
  IEvent,
  IEventHandler,
  Publishable,
} from '../../src/index.js';

class OrderPlacedEvent implements IEvent {
  constructor(public readonly orderId: string) {}
}

@Publishable()
class Order extends AggregateRoot {
  constructor(public readonly id: string) {
    super();
  }

  place() {
    this.apply(new OrderPlacedEvent(this.id));
  }
}

@EventsHandler(OrderPlacedEvent)
class OrderPlacedHandler implements IEventHandler<OrderPlacedEvent> {
  readonly handled: string[] = [];

  handle(event: OrderPlacedEvent) {
    this.handled.push(event.orderId);
  }
}

async function startApp() {
  const moduleRef = await Test.createTestingModule({
    imports: [CqrsModule.forRoot()],
    providers: [OrderPlacedHandler],
  }).compile();
  await moduleRef.init();
  return { moduleRef, handler: moduleRef.get(OrderPlacedHandler) };
}

function placeOrder(id: string) {
  const order = new Order(id);
  order.place();
  order.commit();
}

describe('@Publishable()', () => {
  it('publishes to the next application once the previous one is closed', async () => {
    const first = await startApp();
    placeOrder('order-1');
    await first.moduleRef.close();

    const second = await startApp();
    placeOrder('order-2');
    await second.moduleRef.close();

    expect(first.handler.handled).toEqual(['order-1']);
    expect(second.handler.handled).toEqual(['order-2']);
  });

  it('keeps publishing to the first application while it is running', async () => {
    const first = await startApp();
    const second = await startApp();
    placeOrder('order-1');

    expect(first.handler.handled).toEqual(['order-1']);
    expect(second.handler.handled).toEqual([]);

    await second.moduleRef.close();
    placeOrder('order-2');
    await first.moduleRef.close();

    expect(first.handler.handled).toEqual(['order-1', 'order-2']);
  });
});
