export { defineUpNuxtModule, type UpModuleDefinition } from './nuxt/module.js'
export {
  KIT_PROTOCOL,
  useUpNuxt,
  type UpNuxtContext,
  type UpModuleContext,
} from './context/context.js'
export { UpNuxtError, formatDiagnostic, type DiagnosticInput } from './diagnostics/index.js'
export type * from './contracts/index.js'

export type {
  Component,
  ComponentsDir,
  ModuleDependencies,
  ModuleMeta,
  Nuxt,
  NuxtConfig,
  NuxtHooks,
  NuxtImport,
  NuxtModule,
  NuxtOptions,
  NuxtPage,
} from '@nuxt/schema'

export {
  addComponentsDir,
  addDevServerHandler,
  addImports,
  addImportsDir,
  addNitroPlugin,
  addPlugin,
  addPluginTemplate,
  addServerHandler,
  addServerTemplate,
  addTemplate,
  addTypeTemplate,
  addVitePlugin,
  createIsIgnored,
  createResolver,
  defineNuxtModule,
  extendPages,
  findPath,
  getLayerDirectories,
  getNitroVersion,
  hasNuxtCompatibility,
  hasNuxtModule,
  isIgnored,
  resolveAlias,
  resolveFiles,
  updateTemplates,
  useLogger,
  useNuxt,
  type NuxtLogger,
} from '@nuxt/kit'
