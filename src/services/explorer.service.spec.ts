import { Injectable } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { EventsHandler } from '../decorators/events-handler.decorator.js';
import { IEventHandler } from '../interfaces/index.js';
import { ExplorerService } from './explorer.service.js';

class OrderPlacedEvent {}

@Injectable()
@EventsHandler(OrderPlacedEvent)
class OrderPlacedHandler implements IEventHandler<OrderPlacedEvent> {
  handle() {}
}

describe('ExplorerService', () => {
  describe('when a handler is also exposed through a "useExisting" alias', () => {
    it('should return the handler only once', async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [
          OrderPlacedHandler,
          { provide: 'ORDER_PLACED_HANDLER', useExisting: OrderPlacedHandler },
        ],
      }).compile();

      const explorer = new ExplorerService(moduleRef.get(ModulesContainer));
      const { events } = explorer.explore();

      expect(events).toHaveLength(1);
    });
  });

  describe('when a factory provider also returns the handler instance', () => {
    it('should return the handler only once', async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [
          OrderPlacedHandler,
          {
            provide: 'ORDER_PLACED_HANDLER',
            useFactory: (handler: OrderPlacedHandler) => handler,
            inject: [OrderPlacedHandler],
          },
        ],
      }).compile();

      const explorer = new ExplorerService(moduleRef.get(ModulesContainer));
      const { events } = explorer.explore();

      expect(events).toHaveLength(1);
    });

    it('should return its class provider, whatever the order of the providers', async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [
          {
            provide: 'ORDER_PLACED_HANDLER',
            useFactory: (handler: OrderPlacedHandler) => handler,
            inject: [OrderPlacedHandler],
          },
          OrderPlacedHandler,
        ],
      }).compile();

      const explorer = new ExplorerService(moduleRef.get(ModulesContainer));
      const { events } = explorer.explore();

      expect(events).toHaveLength(1);
      expect(events?.[0]?.metatype).toBe(OrderPlacedHandler);
    });
  });
});
