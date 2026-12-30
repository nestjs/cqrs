import {
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
  Optional,
  Type,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper.js';
import {
  Observable,
  Subscription,
  UnaryFunction,
  defer,
  of,
  pipe,
  timer,
} from 'rxjs';
import { catchError, filter, mergeMap, retry, tap } from 'rxjs/operators';
import { CommandBus } from './command-bus.js';
import { CQRS_MODULE_OPTIONS } from './constants.js';
import {
  EVENTS_HANDLER_METADATA,
  SAGA_METADATA,
} from './decorators/constants.js';
import {
  InvalidSagaException,
  UnsupportedSagaScopeException,
} from './exceptions/index.js';
import { defaultEventIdProvider } from './helpers/default-event-id-provider.js';
import { DefaultPubSub } from './helpers/default-pubsub.js';
import {
  CqrsModuleOptions,
  EventIdProvider,
  ICommand,
  IEvent,
  IEventBus,
  IEventHandler,
  IEventPublisher,
  ISaga,
  PublisherPublishAllResult,
  PublisherPublishResult,
  UnhandledExceptionInfo,
} from './interfaces/index.js';
import { AsyncContext } from './scopes/index.js';
import { UnhandledExceptionBus } from './unhandled-exception-bus.js';
import { ObservableBus } from './utils/index.js';

// With `sagaErrorStrategy: 'resubscribe'`, the first retry comes quickly so a single bad event
// costs little, and the cap keeps a stream that fails on every resubscription to two errors a minute.
const SAGA_RETRY_BASE_DELAY_MS = 100;
const SAGA_RETRY_MAX_DELAY_MS = 30_000;
// An error after this long without one starts again from the base delay; above the cap, so a stream
// that fails on every resubscription keeps backing off.
const SAGA_RETRY_QUIET_PERIOD_MS = 60_000;

export type EventHandlerType<EventBase extends IEvent = IEvent> = Type<
  IEventHandler<EventBase>
>;

export type EventOperator<EventBase extends IEvent = IEvent> = UnaryFunction<
  Observable<EventBase>,
  Observable<any>
>;

/**
 * @publicApi
 */
@Injectable()
export class EventBus<
    EventBase extends IEvent = IEvent,
    Publisher extends IEventPublisher<
      EventBase,
      PublishResult,
      PublishAllResult
    > = IEventPublisher<EventBase, any, any>,
    PublishResult = PublisherPublishResult<Publisher>,
    PublishAllResult = PublisherPublishAllResult<Publisher>,
  >
  extends ObservableBus<EventBase>
  implements IEventBus<EventBase>, OnApplicationShutdown
{
  protected eventIdProvider: EventIdProvider<EventBase>;
  protected readonly subscriptions: Subscription[];

  public readonly eventOperators: EventOperator<EventBase>[] = [];

  private _publisher: Publisher;
  private readonly _logger = new Logger(EventBus.name);

  constructor(
    private readonly commandBus: CommandBus,
    private readonly moduleRef: ModuleRef,
    private readonly unhandledExceptionBus: UnhandledExceptionBus,
    @Optional()
    @Inject(CQRS_MODULE_OPTIONS)
    private readonly options?: CqrsModuleOptions,
  ) {
    super();
    this.subscriptions = [];
    this.eventIdProvider =
      this.options?.eventIdProvider ?? defaultEventIdProvider;

    if (this.options?.eventPublisher) {
      this._publisher = this.options.eventPublisher as Publisher;
    } else {
      this.useDefaultPublisher();
    }
  }

  /**
   * Returns the publisher.
   * Default publisher is `DefaultPubSub` (in memory).
   */
  get publisher(): Publisher {
    return this._publisher;
  }

  /**
   * Sets the publisher.
   * Default publisher is `DefaultPubSub` (in memory).
   * @param _publisher The publisher to set.
   */
  set publisher(_publisher: Publisher) {
    this._publisher = _publisher;
  }

  onApplicationShutdown() {
    this.subscriptions.forEach((subscription) => subscription.unsubscribe());
  }

  /**
   * Publishes an event.
   * @param event The event to publish.
   */
  publish<TEvent extends EventBase>(event: TEvent): PublishResult;
  /**
   * Publishes an event.
   * @param event The event to publish.
   * @param asyncContext Async context
   */
  publish<TEvent extends EventBase>(
    event: TEvent,
    asyncContext: AsyncContext,
  ): PublishResult;
  /**
   * Publishes an event.
   * @param event The event to publish.
   * @param dispatcherContext Dispatcher context
   */
  publish<TEvent extends EventBase, TContext = unknown>(
    event: TEvent,
    dispatcherContext: TContext,
  ): PublishResult;
  /**
   * Publishes an event.
   * @param event The event to publish.
   * @param dispatcherContext Dispatcher context
   * @param asyncContext Async context
   */
  publish<TEvent extends EventBase, TContext = unknown>(
    event: TEvent,
    dispatcherContext: TContext,
    asyncContext: AsyncContext,
  ): PublishResult;
  /**
   * Publishes an event.
   * @param event The event to publish.
   * @param dispatcherOrAsyncContext Dispatcher context or async context
   * @param asyncContext Async context
   */
  publish<TEvent extends EventBase, TContext = unknown>(
    event: TEvent,
    dispatcherOrAsyncContext?: TContext | AsyncContext,
    asyncContext?: AsyncContext,
  ): PublishResult {
    if (!asyncContext && dispatcherOrAsyncContext instanceof AsyncContext) {
      asyncContext = dispatcherOrAsyncContext;
      dispatcherOrAsyncContext = undefined;
    }

    // An event published before, or created with a context, keeps it: it
    // can't be redefined.
    if (asyncContext && !AsyncContext.isAttached(event)) {
      asyncContext.attachTo(event);
    }

    return this._publisher.publish(
      event,
      dispatcherOrAsyncContext,
      asyncContext,
    );
  }

  /**
   * Publishes multiple events.
   * @param events The events to publish.
   */
  publishAll<TEvent extends EventBase>(events: TEvent[]): PublishAllResult;
  /**
   * Publishes multiple events.
   * @param events The events to publish.
   * @param asyncContext Async context
   */
  publishAll<TEvent extends EventBase>(
    events: TEvent[],
    asyncContext: AsyncContext,
  ): PublishAllResult;
  /**
   * Publishes multiple events.
   * @param events The events to publish.
   * @param dispatcherContext Dispatcher context
   */
  publishAll<TEvent extends EventBase, TContext = unknown>(
    events: TEvent[],
    dispatcherContext: TContext,
  ): PublishAllResult;
  /**
   * Publishes multiple events.
   * @param events The events to publish.
   * @param dispatcherContext Dispatcher context
   * @param asyncContext Async context
   */
  publishAll<TEvent extends EventBase, TContext = unknown>(
    events: TEvent[],
    dispatcherContext: TContext,
    asyncContext: AsyncContext,
  ): PublishAllResult;
  /**
   * Publishes multiple events.
   * @param events The events to publish.
   * @param dispatcherOrAsyncContext Dispatcher context or async context
   * @param asyncContext Async context
   */
  publishAll<TEvent extends EventBase, TContext = unknown>(
    events: TEvent[],
    dispatcherOrAsyncContext?: TContext | AsyncContext,
    asyncContext?: AsyncContext,
  ): PublishAllResult {
    if (!asyncContext && dispatcherOrAsyncContext instanceof AsyncContext) {
      asyncContext = dispatcherOrAsyncContext;
      dispatcherOrAsyncContext = undefined;
    }

    if (asyncContext) {
      events.forEach((event) => {
        if (AsyncContext.isAttached(event)) {
          return;
        }
        asyncContext.attachTo(event);
      });
    }

    if (this._publisher.publishAll) {
      return this._publisher.publishAll(
        events,
        dispatcherOrAsyncContext,
        asyncContext,
      );
    }
    return (events || []).map((event) =>
      this._publisher.publish(event, dispatcherOrAsyncContext, asyncContext),
    ) as PublishAllResult;
  }

  bind(handler: InstanceWrapper<IEventHandler<EventBase>>, id: string) {
    const deferred = handler.isDependencyTreeStatic()
      ? (event: EventBase) => () => {
          return Promise.resolve(handler.instance.handle(event));
        }
      : (event: EventBase) => async () => {
          const asyncContext = AsyncContext.of(event) ?? new AsyncContext();

          this.moduleRef.registerRequestByContextId(
            asyncContext,
            asyncContext.id,
          );
          const instance = await this.moduleRef.resolve(
            handler.metatype!,
            asyncContext.id,
            {
              strict: false,
            },
          );
          return instance.handle(event);
        };

    const eventOperator = pipe(
      this.filterEventWithId(id),
      mergeMap((event) =>
        defer(deferred(event)).pipe(
          catchError((error) => {
            if (this.options?.rethrowUnhandled) {
              throw error;
            }
            const unhandledError = this.mapToUnhandledErrorInfo(event, error);
            this.unhandledExceptionBus.publish(unhandledError);
            this._logger.error(
              `"${handler.instance?.constructor.name ?? handler.name}" has thrown an unhandled exception.`,
              error,
            );
            return of();
          }),
        ),
      ),
    );

    this.eventOperators.push(eventOperator);
    const subscription = this.subject$.pipe(eventOperator).subscribe();
    this.subscriptions.push(subscription);
  }

  registerSagas(wrappers: InstanceWrapper<object>[] = []) {
    const sagas = wrappers
      .map((wrapper) => {
        // The metatype of a factory provider is the factory, and a value provider has none.
        const target = wrapper.instance?.constructor ?? wrapper.metatype;
        const metadata = Reflect.getMetadata(SAGA_METADATA, target!) ?? [];

        if (!wrapper.isDependencyTreeStatic()) {
          throw new UnsupportedSagaScopeException();
        }
        const instance = wrapper.instance;
        return metadata.map((key: string) => {
          const sagaFn = instance[key].bind(instance);
          Object.defineProperty(sagaFn, 'name', {
            value: key,
            writable: false,
            configurable: false,
          });

          return sagaFn;
        });
      })
      .reduce((a, b) => a.concat(b), [] as ISaga<EventBase>[]);

    sagas.forEach((saga: ISaga<EventBase>) => this.registerSaga(saga));
  }

  register(handlers: InstanceWrapper<IEventHandler<EventBase>>[] = []) {
    handlers.forEach((handler) => this.registerHandler(handler));
  }

  protected registerHandler(
    handler: InstanceWrapper<IEventHandler<EventBase>>,
  ) {
    const typeRef = (handler.instance?.constructor ?? handler.metatype) as Type<
      IEventHandler<EventBase>
    >;

    const events = this.reflectEvents(typeRef);
    events.forEach((event) => {
      const eventId = this.eventIdProvider.getEventId(event);
      this.bind(handler, eventId!);
    });
  }

  protected filterEventWithId(id: string | null) {
    if (!id) {
      return tap<EventBase>();
    }
    return filter<EventBase>((event) => {
      const { constructor } = Object.getPrototypeOf(event);
      if (!constructor) {
        return false;
      }
      return this.eventIdProvider.getEventId(constructor) === id;
    });
  }

  protected registerSaga(saga: ISaga<EventBase>) {
    if (typeof saga !== 'function') {
      throw new InvalidSagaException();
    }
    const stream$ = saga(this);
    if (!(stream$ instanceof Observable)) {
      throw new InvalidSagaException();
    }

    const reportError = (error: unknown) => {
      if (this.options?.rethrowUnhandled) {
        throw error;
      }

      const unhandledError = this.mapToUnhandledErrorInfo(saga.name, error);
      this.unhandledExceptionBus.publish(unhandledError);
      this._logger.error(
        `Saga "${saga.name}" has thrown an unhandled exception.`,
        error,
      );
    };

    // Counted here rather than with rxjs's `retryCount`, which can only reset on success (`resetOnSuccess`),
    // and a `shareReplay` that replays a valid event would then reset it on every resubscription.
    let attempt = 0;
    let lastErrorAt = -Infinity;
    const recoverFromError =
      this.options?.sagaErrorStrategy === 'resubscribe'
        ? retry<ICommand>({
            delay: (error) => {
              reportError(error);
              const now = performance.now();
              attempt =
                now - lastErrorAt < SAGA_RETRY_QUIET_PERIOD_MS
                  ? attempt + 1
                  : 1;
              lastErrorAt = now;
              return timer(
                Math.min(
                  SAGA_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1),
                  SAGA_RETRY_MAX_DELAY_MS,
                ),
              );
            },
          })
        : catchError<ICommand, Observable<never>>((error) => {
            reportError(error);
            return of();
          });

    const subscription = stream$
      .pipe(
        filter((e) => !!e),
        recoverFromError,
        mergeMap((command) =>
          defer(() => this.commandBus.execute(command)).pipe(
            catchError((error) => {
              if (this.options?.rethrowUnhandled) {
                throw error;
              }

              const unhandledError = this.mapToUnhandledErrorInfo(
                command,
                error,
              );
              this.unhandledExceptionBus.publish(unhandledError);
              this._logger.error(
                `Command handler which execution was triggered by Saga has thrown an unhandled exception.`,
                error,
              );
              return of();
            }),
          ),
        ),
      )
      .subscribe();

    this.subscriptions.push(subscription);
  }

  private reflectEvents(
    handler: EventHandlerType<EventBase>,
  ): Type<EventBase>[] {
    return Reflect.getMetadata(EVENTS_HANDLER_METADATA, handler);
  }

  private useDefaultPublisher() {
    this._publisher = new DefaultPubSub<EventBase>(
      this.subject$,
    ) as unknown as Publisher;
  }

  private mapToUnhandledErrorInfo(
    eventOrCommand: IEvent | ICommand | string,
    exception: unknown,
  ): UnhandledExceptionInfo {
    return {
      cause: eventOrCommand,
      exception,
    };
  }
}
