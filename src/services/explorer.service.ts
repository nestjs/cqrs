import { Injectable } from '@nestjs/common';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper.js';
import { Module } from '@nestjs/core/injector/module.js';
import { ModulesContainer } from '@nestjs/core/injector/modules-container.js';
import {
  COMMAND_HANDLER_METADATA,
  EVENTS_HANDLER_METADATA,
  QUERY_HANDLER_METADATA,
  SAGA_METADATA,
} from '../decorators/constants.js';
import {
  ICommandHandler,
  IEvent,
  IEventHandler,
  IQueryHandler,
} from '../interfaces/index.js';
import { ProvidersIntrospectionResult } from '../interfaces/providers-introspection-result.interface.js';

@Injectable()
export class ExplorerService<EventBase extends IEvent = IEvent> {
  constructor(private readonly modulesContainer: ModulesContainer) {}

  explore(): ProvidersIntrospectionResult {
    const modules = [...this.modulesContainer.values()];
    const commands = this.flatMap<ICommandHandler>(modules, (instance) =>
      this.filterByMetadataKey(instance, COMMAND_HANDLER_METADATA),
    );
    const queries = this.flatMap<IQueryHandler>(modules, (instance) =>
      this.filterByMetadataKey(instance, QUERY_HANDLER_METADATA),
    );
    const events = this.flatMap<IEventHandler<EventBase>>(modules, (instance) =>
      this.filterByMetadataKey(instance, EVENTS_HANDLER_METADATA),
    );
    const sagas = this.flatMap(modules, (instance) =>
      this.filterByMetadataKey(instance, SAGA_METADATA),
    );
    return { commands, queries, events, sagas };
  }

  flatMap<T extends object>(
    modules: Module[],
    callback: (instance: InstanceWrapper) => InstanceWrapper<any> | undefined,
  ): InstanceWrapper<T>[] {
    const items = modules
      .map((moduleRef) => [...moduleRef.providers.values()].map(callback))
      .reduce((a, b) => a.concat(b), []);
    // A factory provider can return another provider's instance: return each
    // instance once, through its class provider when there is one.
    const wrappers: InstanceWrapper[] = [];
    const indexByInstance = new Map<object, number>();
    for (const item of items) {
      if (!item) {
        continue;
      }
      const { instance } = item;
      const index = instance ? indexByInstance.get(instance) : undefined;
      if (index === undefined) {
        if (instance) {
          indexByInstance.set(instance, wrappers.length);
        }
        wrappers.push(item);
      } else if (item.metatype === instance.constructor) {
        wrappers[index] = item;
      }
    }
    return wrappers as InstanceWrapper<T>[];
  }

  filterByMetadataKey(wrapper: InstanceWrapper, metadataKey: string) {
    if (wrapper.isAlias) {
      return;
    }
    const clsRef = wrapper.instance?.constructor ?? wrapper.metatype;
    if (!clsRef) {
      return;
    }
    const metadata = Reflect.getMetadata(metadataKey, clsRef);
    if (!metadata) {
      return;
    }
    return wrapper;
  }
}
