/* eslint-disable @typescript-eslint/no-unused-vars */
import type { Type } from '@nestjs/common';
import type {
  IEvent,
  IEventHandler,
  IAggregateRoot,
} from '../interfaces/index.js';

const INTERNAL_EVENTS = Symbol();
const IS_AUTO_COMMIT_ENABLED = Symbol();

export type AbstractConstructor<T = {}> = abstract new (...args: any[]) => T;

/**
 * Adds the Aggregate Root functionality to a base class.
 * An aggregate root is an entity that represents a meaningful concept in the domain.
 * It is the root of an aggregate, which is a cluster of domain objects that can be treated as a single unit.
 *
 * @template EventBase The base type of the events.
 * @template TBase The base class type.
 */
export function WithAggregateRoot<
  EventBase extends IEvent = IEvent,
  TBase extends AbstractConstructor = AbstractConstructor,
>(Base: TBase) {
  abstract class AggregateRoot
    extends Base
    implements IAggregateRoot<EventBase>
  {
    public [IS_AUTO_COMMIT_ENABLED] = false;
    // Kept in a holder so that commit() can replace the array, even on a frozen aggregate.
    private readonly [INTERNAL_EVENTS]: { events: EventBase[] } = {
      events: [],
    };

    set autoCommit(value: boolean) {
      this[IS_AUTO_COMMIT_ENABLED] = value;
    }

    get autoCommit(): boolean {
      return this[IS_AUTO_COMMIT_ENABLED];
    }

    publish<T extends EventBase = EventBase>(
      event: T,
      dispatcherContext?: unknown,
    ): any {}

    publishAll<T extends EventBase = EventBase>(
      events: T[],
      dispatcherContext?: unknown,
    ): any {}

    commit(dispatcherContext?: unknown): any {
      const { events } = this[INTERNAL_EVENTS];
      // With a dispatcher context, the caller awaits the publisher, which may read
      // the events after it returns: hand it a copy, as the events are cleared below.
      const result =
        dispatcherContext === undefined
          ? this.publishAll(events)
          : this.publishAll([...events], dispatcherContext);
      // Cleared once the publisher has been called, not once it settles (as before):
      // a caller that doesn't await must not publish the same events twice. A new array
      // replaces the one the publisher got, so that it can still read it after an await.
      this[INTERNAL_EVENTS].events = [];
      return result;
    }

    uncommit() {
      this[INTERNAL_EVENTS].events.length = 0;
    }

    getUncommittedEvents(): EventBase[] {
      return this[INTERNAL_EVENTS].events;
    }

    loadFromHistory(history: EventBase[]) {
      history.forEach((event) => this.apply(event, true));
    }

    apply<T extends EventBase = EventBase>(
      event: T,
      isFromHistory?: boolean,
    ): void;
    apply<T extends EventBase = EventBase>(
      event: T,
      options?: { fromHistory?: boolean; skipHandler?: boolean },
    ): void;
    apply<T extends EventBase = EventBase>(
      event: T,
      optionsOrIsFromHistory:
        boolean | { fromHistory?: boolean; skipHandler?: boolean } = {},
    ): void {
      const isFromHistory =
        (typeof optionsOrIsFromHistory === 'boolean'
          ? optionsOrIsFromHistory
          : optionsOrIsFromHistory.fromHistory) ?? false;

      const skipHandler =
        typeof optionsOrIsFromHistory === 'boolean'
          ? false
          : optionsOrIsFromHistory.skipHandler;

      // An event replayed from history was published when it first happened.
      if (!isFromHistory) {
        if (this.autoCommit) {
          this.publish(event);
        } else {
          this[INTERNAL_EVENTS].events.push(event);
        }
      }

      if (!skipHandler) {
        const handler = this.getEventHandler(event);
        handler && handler.call(this, event);
      }
    }

    protected getEventHandler<T extends EventBase = EventBase>(
      event: T,
    ): Type<IEventHandler> | undefined {
      const handler = `on${this.getEventName(event)}`;
      return (this as any)[handler];
    }

    protected getEventName(event: any): string {
      const { constructor } = Object.getPrototypeOf(event);
      return constructor.name as string;
    }
  }
  return AggregateRoot as unknown as abstract new <
    T extends IEvent = EventBase,
  >(
    ...args: any[]
  ) => IAggregateRoot<T> & InstanceType<TBase>;
}
