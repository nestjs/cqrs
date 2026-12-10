import { ModuleRef } from '@nestjs/core';
import type { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper.js';
import type { AsyncContext } from '../scopes/index.js';

export function resolveScopedHandler<T>(
  handler: InstanceWrapper<T>,
  context: AsyncContext,
  moduleRef: ModuleRef,
): Promise<T> {
  const hostRef = handler.host?.getProviderByKey<ModuleRef>(ModuleRef).instance;
  if (hostRef) {
    return hostRef.resolve<T>(handler.token, context.id);
  }
  return moduleRef.resolve<T>(handler.token ?? handler.metatype!, context.id, {
    strict: false,
  });
}
