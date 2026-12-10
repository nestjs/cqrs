import { Module, Scope } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  CommandBus,
  CommandHandler,
  CqrsModule,
  EventBus,
  EventsHandler,
  QueryBus,
  QueryHandler,
} from '../../src/index.js';
import { waitImmediate } from '../utils/wait-immediate.js';

class CreateOrder {}
class GetOrder {}
class OrderCreated {
  handled = false;
}

@CommandHandler(CreateOrder, { scope: Scope.REQUEST })
class CreateOrderHandler {
  execute() {
    return 'created';
  }
}

@QueryHandler(GetOrder, { scope: Scope.REQUEST })
class GetOrderHandler {
  execute() {
    return 'found';
  }
}

@EventsHandler(OrderCreated, { scope: Scope.REQUEST })
class OrderCreatedHandler {
  handle(event: OrderCreated) {
    event.handled = true;
  }
}

const token = Symbol('handler');

@Module({ providers: [{ provide: token, useClass: CreateOrderHandler }] })
class CommandsModule {}

@Module({ providers: [{ provide: token, useClass: GetOrderHandler }] })
class QueriesModule {}

@Module({ providers: [{ provide: token, useClass: OrderCreatedHandler }] })
class EventsModule {}

describe('request-scoped handlers registered with a custom provider token', () => {
  let app: TestingModule;

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        CqrsModule.forRoot(),
        CommandsModule,
        QueriesModule,
        EventsModule,
      ],
    }).compile();
    await app.init();
  });

  afterAll(() => app.close());

  it('resolves the command handler from its module', async () => {
    await expect(app.get(CommandBus).execute(new CreateOrder())).resolves.toBe(
      'created',
    );
  });

  it('resolves the query handler from its module', async () => {
    await expect(app.get(QueryBus).execute(new GetOrder())).resolves.toBe(
      'found',
    );
  });

  it('resolves the event handler from its module', async () => {
    const event = new OrderCreated();
    app.get(EventBus).publish(event);
    await waitImmediate();
    expect(event.handled).toBe(true);
  });
});
