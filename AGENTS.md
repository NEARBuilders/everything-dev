<!-- intent-skills:start -->
# TanStack Intent - before editing files, run the matching guidance command.
tanstackIntent:
  - id: "@hot-labs/near-connect#near-connect-quickstart"
    run: "pnpm dlx @tanstack/intent@latest load @hot-labs/near-connect#near-connect-quickstart"
    for: "Install and set up @hot-labs/near-connect for NEAR blockchain wallet connection. Covers NearConnector initialization, connect/disconnect, wallet:signIn and wallet:signOut events, feature filtering, WalletConnect configuration, and manifest auto-updating. Use when adding NEAR wallet support to a dapp, configuring WalletConnect for mobile wallets, or troubleshooting wallet visibility issues."
  - id: "@hot-labs/near-connect#near-connect-transactions"
    run: "pnpm dlx @tanstack/intent@latest load @hot-labs/near-connect#near-connect-transactions"
    for: "Send transactions and sign messages with @hot-labs/near-connect. Covers ConnectorAction format (FunctionCall, Transfer, etc.), @near-js Action compatibility, signAndSendTransaction, signAndSendTransactions, signMessage, signInAndSignMessage, signDelegateActions, and function call access key parameters. Use when a dapp needs to call a NEAR contract, sign a message for authentication, or add a limited-access key."
  - id: "@tanstack/devtools#devtools-app-setup"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/devtools#devtools-app-setup"
    for: "Install TanStack Devtools, pick framework adapter (React/Vue/Solid/Preact), register plugins via plugins prop, configure shell (position, hotkeys, theme, hideUntilHover, requireUrlFlag, eventBusConfig). TanStackDevtools component, defaultOpen, localStorage persistence."
  - id: "@tanstack/devtools#devtools-marketplace"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/devtools#devtools-marketplace"
    for: "Publish plugin to npm and submit to TanStack Devtools Marketplace. PluginMetadata registry format, plugin-registry.ts, pluginImport (importName, type), requires (packageName, minVersion), framework tagging, multi-framework submissions, featured plugins."
  - id: "@tanstack/devtools#devtools-plugin-panel"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/devtools#devtools-plugin-panel"
    for: "Build devtools panel components that display emitted event data. Listen via EventClient.on(), handle theme (light/dark), use @tanstack/devtools-ui components. Plugin registration (name, render, id, defaultOpen), lifecycle (mount, activate, destroy), max 3 active plugins. Two paths: Solid.js core with devtools-ui for multi-framework support, or framework-specific panels."
  - id: "@tanstack/devtools#devtools-production"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/devtools#devtools-production"
    for: "Handle devtools in production vs development. removeDevtoolsOnBuild, devDependency vs regular dependency, conditional imports, NoOp plugin variants for tree-shaking, non-Vite production exclusion patterns."
  - id: "@tanstack/devtools-event-client#devtools-bidirectional"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/devtools-event-client#devtools-bidirectional"
    for: "Two-way event patterns between devtools panel and application. App-to-devtools observation, devtools-to-app commands, time-travel debugging with snapshots and revert. structuredClone for snapshot safety, distinct event suffixes for observation vs commands, serializable payloads only."
  - id: "@tanstack/devtools-event-client#devtools-event-client"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/devtools-event-client#devtools-event-client"
    for: "Create typed EventClient for a library. Define event maps with typed payloads, pluginId auto-prepend namespacing, emit()/on()/onAll()/onAllPluginEvents() API. Connection lifecycle (5 retries, 300ms), event queuing, enabled/disabled state, SSR fallbacks, singleton pattern. Unique pluginId requirement to avoid event collisions."
  - id: "@tanstack/devtools-event-client#devtools-instrumentation"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/devtools-event-client#devtools-instrumentation"
    for: "Analyze library codebase for critical architecture and debugging points, add strategic event emissions. Identify middleware boundaries, state transitions, lifecycle hooks. Consolidate events (1 not 15), debounce high-frequency updates, DRY shared payload fields, guard emit() for production. Transparent server/client event bridging."
  - id: "@tanstack/react-table#create-table-hook"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/react-table#create-table-hook"
    for: "Build reusable React table infrastructure with createTableHook, useAppTable, createAppColumnHelper, shared features/defaults, component registries, AppTable/AppCell/AppHeader wrappers, and typed context hooks. Load for recurring application table conventions, scoped contexts, HMR cycles, or table prop drilling."
  - id: "@tanstack/react-table#getting-started"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/react-table#getting-started"
    for: "Create and render a TanStack React Table v9 table with useTable, tableFeatures, stable data and columns, row/header models, and table.FlexRender. Load for a first React table, headless rendering, or when v8 useReactTable examples are producing the wrong setup."
  - id: "@tanstack/react-table#migrate-v8-to-v9"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/react-table#migrate-v8-to-v9"
    for: "Perform a complete @tanstack/react-table v8-to-v9 migration: hook and feature architecture, row-model slots, React state and subscriptions, rendering, composable tables, type helpers, and every shared API rename and semantic change. Use for migration plans, implementation, or audits. Treat useLegacyTable only as a deprecated temporary bridge."
  - id: "@tanstack/react-table#table-state"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/react-table#table-state"
    for: "Read, select, subscribe to, and control React Table V9 state with useTable selectors, table.state, table.Subscribe, table.atoms, table.store, and external TanStack Store atoms. Load for controlled state, render performance, or React Compiler builder-method subscription problems."
  - id: "@tanstack/react-table#with-tanstack-query"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/react-table#with-tanstack-query"
    for: "Compose React Table v9 with TanStack Query for server filtering, sorting, pagination, and infinite data. Load for query-key table state, manual* processing boundaries, server rowCount, keepPreviousData, or avoiding duplicated query-result state."
  - id: "@tanstack/react-table#with-tanstack-virtual"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/react-table#with-tanstack-virtual"
    for: "Virtualize final React Table row or column models with TanStack Virtual. Load for useVirtualizer counts, scroll elements, stable keys, data-index measurement, dynamic heights, sticky headers/columns, grid/flex geometry, or infinite fetching; Virtual is renderer composition, not a Table feature."
  - id: "@tanstack/router-core#router-core"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core"
    for: "Framework-agnostic core concepts for TanStack Router: route trees, createRouter, createRoute, createRootRoute, createRootRouteWithContext, addChildren, Register type declaration, route matching, route sorting, file naming conventions. Entry point for all router skills."
  - id: "@tanstack/router-core#router-core/auth-and-guards"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core/auth-and-guards"
    for: "Route protection with beforeLoad, redirect()/throw redirect(), isRedirect helper, authenticated layout routes (_authenticated), non-redirect auth (inline login), RBAC with roles and permissions, auth provider integration (Auth0, Clerk, Supabase), router context for auth state."
  - id: "@tanstack/router-core#router-core/code-splitting"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core/code-splitting"
    for: "Automatic code splitting (autoCodeSplitting), .lazy.tsx convention, createLazyFileRoute, createLazyRoute, lazyRouteComponent, getRouteApi for typed hooks in split files, codeSplitGroupings per-route override, splitBehavior programmatic config, critical vs non-critical properties."
  - id: "@tanstack/router-core#router-core/data-loading"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core/data-loading"
    for: "Route loader option, loaderDeps for cache keys, staleTime/gcTime/ defaultPreloadStaleTime SWR caching, pendingComponent/pendingMs/ pendingMinMs, errorComponent/onError/onCatch, beforeLoad, router context and createRootRouteWithContext DI pattern, router.invalidate, Await component, deferred data loading with unawaited promises."
  - id: "@tanstack/router-core#router-core/navigation"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core/navigation"
    for: "Link component, useNavigate, Navigate component, router.navigate, ToOptions/NavigateOptions/LinkOptions, from/to relative navigation, activeOptions/activeProps, preloading (intent/viewport/render), preloadDelay, navigation blocking (useBlocker, Block), createLink, linkOptions helper, scroll restoration, MatchRoute."
  - id: "@tanstack/router-core#router-core/not-found-and-errors"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core/not-found-and-errors"
    for: "notFound() function, notFoundComponent, defaultNotFoundComponent, notFoundMode (fuzzy/root), errorComponent, CatchBoundary, CatchNotFound, isNotFound, NotFoundRoute (deprecated), route masking (mask option, createRouteMask, unmaskOnReload)."
  - id: "@tanstack/router-core#router-core/path-params"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core/path-params"
    for: "Dynamic path segments ($paramName), splat routes ($ / _splat), optional params ({-$paramName}), prefix/suffix patterns ({$param}.ext), useParams, params.parse/stringify, pathParamsAllowedCharacters, i18n locale patterns."
  - id: "@tanstack/router-core#router-core/search-params"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core/search-params"
    for: "validateSearch, search param validation with Zod/Valibot/ArkType adapters, fallback(), search middlewares (retainSearchParams, stripSearchParams), custom serialization (parseSearch, stringifySearch), search param inheritance, loaderDeps for cache keys, reading and writing search params."
  - id: "@tanstack/router-core#router-core/ssr"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core/ssr"
    for: "Non-streaming and streaming SSR, RouterClient/RouterServer, renderRouterToString/renderRouterToStream, createRequestHandler, defaultRenderHandler/defaultStreamHandler, HeadContent/Scripts components, head route option (meta/links/styles/scripts), ScriptOnce, automatic loader dehydration/hydration, memory history on server, data serialization, document head management."
  - id: "@tanstack/router-core#router-core/type-safety"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-core#router-core/type-safety"
    for: "Full type inference philosophy (never cast, never annotate inferred values), Register module declaration, from narrowing on hooks and Link, strict:false for shared components, getRouteApi for code-split typed access, addChildren with object syntax for TS perf, LinkProps and ValidateLinkOptions type utilities, as const satisfies pattern."
  - id: "@tanstack/router-plugin#router-plugin"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/router-plugin#router-plugin"
    for: "TanStack Router bundler plugin for route generation and automatic code splitting. Supports Vite, Webpack, Rspack, and esbuild. Configures autoCodeSplitting, routesDirectory, target framework, and code split groupings."
  - id: "@tanstack/table-core#aggregation"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#aggregation"
    for: "Aggregate TanStack Table columns independently of grouping, including grand totals, caller-selected row totals, multiple keyed aggregations, custom context-based definitions, grouped merges, manual values, and worker constraints."
  - id: "@tanstack/table-core#api-not-found"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#api-not-found"
    for: "Diagnose missing TanStack Table v9 exports, options, state slices, and instance methods. Load before inventing an API when code sees a type error, undefined feature method, absent object key, adapter mismatch, or v8-shaped example."
  - id: "@tanstack/table-core#cell-selection"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#cell-selection"
    for: "Select, add, and subtract rectangular cell ranges with cellSelectionFeature: ordered include/exclude operations keyed by row and column id, modifier dragging, final positive bounds, selection edges, render-order resolution under pinning, and autoResetCellSelection. Load for spreadsheet-style selection, “select all except” behavior, unexpected range changes after sorting or reordering, drag performance, or copy-to-clipboard."
  - id: "@tanstack/table-core#cell-spanning"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#cell-spanning"
    for: "Merge adjacent body cells with cellSpanningFeature: value-based rowSpan opt-in per column via spanRows, per-row colSpan via spanColumns, and the covered-cell convention where a span of 0 means skip the cell. Load for merged data grids, spans that disappear after sorting or paginating, ragged table rows, or a cell that unexpectedly merges down the whole tbody."
  - id: "@tanstack/table-core#client-vs-server"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#client-vs-server"
    for: "Choose client or server ownership for filtering, grouping, sorting, expanding, and pagination in TanStack Table v9. Load for manual* flags, mixed pipelines, server counts, or deciding which dataset each row-model stage receives."
  - id: "@tanstack/table-core#column-faceting"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#column-faceting"
    for: "Build faceted filter UIs with columnFacetingFeature, facetedRowModel, facetedUniqueValues, and facetedMinMaxValues. Load for facet counts, numeric ranges, own-filter exclusion, or server-page facet completeness."
  - id: "@tanstack/table-core#column-filtering"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#column-filtering"
    for: "Filter columns with columnFilteringFeature, filteredRowModel, filterFns, filterMeta, nested-row direction, and manualFiltering. Load for accessor compatibility, controlled filter updaters, fuzzy metadata, or client/server ownership."
  - id: "@tanstack/table-core#column-ordering"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#column-ordering"
    for: "Control TanStack Table v9 leaf columnOrder with stable IDs while accounting for pinning regions, visibility, and groupedColumnMode precedence. Load for drag-and-drop columns or rendered order that differs from state."
  - id: "@tanstack/table-core#column-pinning"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#column-pinning"
    for: "Pin columns into logical start, center, and end regions with columnPinningFeature and renderer-owned sticky CSS. Load for RTL offsets, z-index, backgrounds, overflow, widths, gaps, or overlaps."
  - id: "@tanstack/table-core#column-resizing"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#column-resizing"
    for: "Wire columnResizingFeature, header.getResizeHandler, resize mode and direction, pointer or touch events, and performant CSS-variable updates. Load when resize state changes but widths do not, or large tables resize slowly."
  - id: "@tanstack/table-core#column-sizing"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#column-sizing"
    for: "Use columnSizingFeature numeric size, minSize, maxSize, getSize, getStart, getAfter, and total-size APIs in table, grid, or flex CSS. Load for auto or percentage misconceptions and sizing/pinning layout mismatch."
  - id: "@tanstack/table-core#column-visibility"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#column-visibility"
    for: "Hide columns with columnVisibilityFeature while rendering visibility-aware header, column, and cell collections. Load when hidden columns remain in the DOM, false-versus-absent state is confused, or enableHiding is misunderstood."
  - id: "@tanstack/table-core#core"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#core"
    for: "Use TanStack Table v9 as a headless data-grid state and row-processing engine. Load for first-table architecture, stable data and columns, row numbering with getDisplayIndex, semantic rendering, framework adapter choice, or deciding what Table owns versus the renderer."
  - id: "@tanstack/table-core#custom-features"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#custom-features"
    for: "Author a TanStack Table v9 feature plugin across every FeatureMap and API installation surface: state, options, column definitions, table, column, row, cell, header, row-model functions/caches, defaults, prototypes, and table/row/column instance data lifecycles. Load for initTableInstanceData, resetTableInstanceData, constructTableAPIs, or reusable behavior not covered by built-ins, meta, or option composition."
  - id: "@tanstack/table-core#expanding"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#expanding"
    for: "Expand hierarchical subrows or custom detail panels with rowExpandingFeature, expandedRowModel, getSubRows, getRowCanExpand, manualExpanding, and paginateExpandedRows. Load when expansion state changes but no UI appears."
  - id: "@tanstack/table-core#global-filtering"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#global-filtering"
    for: "Apply globalFilter across eligible columns with globalFilteringFeature, columnFilteringFeature, filteredRowModel, globalFilterFn, and manual server filtering. Load when columns unexpectedly participate or a global filter changes state without changing rows."
  - id: "@tanstack/table-core#grouping"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#grouping"
    for: "Group rows with columnGroupingFeature, groupedRowModel, groupedColumnMode, and manualGrouping. Load for grouped or placeholder cells and grouping interactions with expansion or pagination."
  - id: "@tanstack/table-core#migrate-v8-to-v9"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#migrate-v8-to-v9"
    for: "Perform a complete TanStack Table v8-to-v9 migration audit: feature registration, row-model and function-registry slots, state/store changes, prototype methods, column pinning and resizing renames, sorting and selection semantics, removed internals, helpers, meta typing, and generic changes. Load this shared inventory before the installed framework adapter's migration skill."
  - id: "@tanstack/table-core#pagination"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#pagination"
    for: "Paginate with rowPaginationFeature and paginatedRowModel or manualPagination. Load for pageIndex/pageSize state, rowCount/pageCount, unknown next-page limits, already-paginated server data, or autoResetPageIndex surprises."
  - id: "@tanstack/table-core#row-pinning"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#row-pinning"
    for: "Pin stable row IDs into top, center, and bottom collections with rowPinningFeature and keepPinnedRows. Load for filtering/pagination visibility, explicit region rendering, or renderer-owned sticky CSS."
  - id: "@tanstack/table-core#row-selection"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#row-selection"
    for: "Maintain rowSelection ID state with stable getRowId, single, multi, subrow, and Shift-range rules, selected row models, handler anchors, and manual-pagination semantics. Load when implementing getToggleSelectedHandler, enableRowRangeSelection, selectChildren, deselectParents, or selected IDs that outlive loaded Row objects."
  - id: "@tanstack/table-core#sorting"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#sorting"
    for: "Sort with rowSortingFeature, sortedRowModel, sortFns, multi-sort and removal options, sortUndefined, and manualSorting. Load for comparator direction, incoming server order, or product-specific sorting cycles."
  - id: "@tanstack/table-core#table-features"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#table-features"
    for: "Register TanStack Table v9 tableFeatures, feature plugins, create*RowModel factories, and function registries in prerequisite order. Load when an option, state slice, or instance API is missing, or when choosing explicit features versus stockFeatures."
  - id: "@tanstack/table-core#typescript"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/table-core#typescript"
    for: "Preserve TanStack Table v9 inference with createColumnHelper, columns(), tableOptions, tableFeatures, and metaHelper. Load for ColumnDef errors, reusable tables, typed meta, named registries, or unnecessary manual feature generics."
  - id: "@tanstack/virtual-file-routes#virtual-file-routes"
    run: "pnpm dlx @tanstack/intent@latest load @tanstack/virtual-file-routes#virtual-file-routes"
    for: "Programmatic route tree building as an alternative to filesystem conventions: rootRoute, index, route, layout, physical, defineVirtualSubtreeConfig. Use with TanStack Router plugin's virtualRouteConfig option."
  - id: "better-near-auth#auth-plugin"
    run: "pnpm dlx @tanstack/intent@latest load better-near-auth#auth-plugin"
    for: "Mount and consume the @everything-dev/auth-plugin in an everything-dev or every-plugin project. Register it in bos.config.json, wire the Better Auth client into the UI with siwnClient/passkey/API-key/organization plugins, protect routes with session checks, compose with the auth plugin in-process via createPlugin.withPlugins, and use the auth context (getContext) in your own oRPC middleware. Sub-account creation is supported in bos.config.json for scalar fields (parentHasFullAccess, minDeposit, deploy.fromPublished, init with static args). Load when adding auth to an everything.dev app, configuring SIWN recipients from runtime config, calling auth endpoints from another plugin, or debugging auth context resolution. As of better-near-auth 1.8.2 the client uses getNearClient() (not .client) and signIn.near / near.link refresh the session atomically."
  - id: "better-near-auth#client"
    run: "pnpm dlx @tanstack/intent@latest load better-near-auth#client"
    for: "Set up the siwnClient plugin for Better Auth client, configure NEAR wallet connection via NearConnect, use authClient.near actions for sign-in, profile lookup, account management, delegate action building with TransactionBuilder, and relay submission. Load when implementing NEAR wallet sign-in on the client, using authClient.near.* methods, or building delegate actions for gasless relay."
  - id: "better-near-auth#relay"
    run: "pnpm dlx @tanstack/intent@latest load better-near-auth#relay"
    for: "Configure the gasless NEP-366 delegate action relayer in ephemeral or explicit mode, relay signed delegate actions on-chain, enforce contract whitelisting and gas/deposit limits, check relay status and history, and use the contract view endpoint. Load when setting up relayer config or debugging relay failures."
  - id: "better-near-auth#siwn"
    run: "pnpm dlx @tanstack/intent@latest load better-near-auth#siwn"
    for: "Set up the SIWN server plugin for Better Auth, configure NEP-413 authentication with recipient and API key, handle nonce generation, signature verification, account linking and unlinking, and NEAR profile lookup. Load when adding NEAR wallet sign-in to a Better Auth server, configuring siwn() plugin options, or debugging NEP-413 verify or nonce issues."
  - id: "better-near-auth#subaccount"
    run: "pnpm dlx @tanstack/intent@latest load better-near-auth#subaccount"
    for: "Configure sub-account creation with parent ownership, contract deployment, init calls, composable transaction hooks, and lifecycle callbacks with automatic rollback. Load when setting up subAccount config, deploying contracts to new sub-accounts, or handling post-creation side effects. Sub-account creation surface has been stable since 1.7.0; the 1.8.x client improvements (getNearClient, detectNearAccount, session-signal notify) do not change the createSubAccount / checkSubAccountAvailability endpoints."
  - id: "better-near-auth#tanstack"
    run: "pnpm dlx @tanstack/intent@latest load better-near-auth#tanstack"
    for: "Integrate better-near-auth with TanStack Router (SSR or CSR). Set up auth client as a router context singleton, useAuthClient hook, session query options, inferred types from AuthClient, and ensureConnected before signing. Load when scaffolding a new TanStack Router app with better-near-auth, wiring auth into router context, or debugging wallet state loss after sign-in in SSR/CSR TanStack apps."
  - id: "dotenv#dotenv"
    run: "pnpm dlx @tanstack/intent@latest load dotenv#dotenv"
    for: "Load environment variables from a .env file into process.env for Node.js applications. Use when configuring apps with secrets, setting up local development environments, managing API keys and database uRLs, parsing .env file contents, or populating environment variables programmatically. Always use this skill when the user mentions .env, even for simple tasks like \"set up dotenv\" — the skill contains critical gotchas (encrypted keys, variable expansion, command substitution) that prevent common production issues."
  - id: "dotenv#dotenvx"
    run: "pnpm dlx @tanstack/intent@latest load dotenv#dotenvx"
    for: "Use dotenvx to run commands with environment variables, manage multiple .env files, expand variables, and encrypt env files for safe commits and CI/CD."
  - id: "every-plugin#plugin-client"
    run: "pnpm dlx @tanstack/intent@latest load every-plugin#plugin-client"
    for: "Connect to and consume deployed everything.dev plugins from an external app, child project, or script. Use when creating API/auth clients, reading runtime config, authenticating with API keys or sessions, or calling plugin routes programmatically."
  - id: "every-plugin#plugin-development"
    run: "pnpm dlx @tanstack/intent@latest load every-plugin#plugin-development"
    for: "Build every-plugin modules with oRPC contracts, Effect services, and Module Federation. Use when creating or modifying plugins under plugins/ or the _template scaffold."
  - id: "every-plugin#plugin-testing"
    run: "pnpm dlx @tanstack/intent@latest load every-plugin#plugin-testing"
    for: "Test every-plugin modules with vitest and the plugin runtime. Use when writing or modifying plugin tests under plugins/*/src/__tests__/ or plugins/*/tests/."
  - id: "everything-dev#add-a-route"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#add-a-route"
    for: "Add one API endpoint end to end in everything.dev — contract route with Zod schemas, Effect-native handler in the plugin router, UI call via useApiClient, route file rendering the data, typecheck, publish. Use when adding an API endpoint, wiring a new UI page to app data, or debugging the contract/handler/client chain."
  - id: "everything-dev#api-and-auth"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#api-and-auth"
    for: "API architecture, oRPC contracts, auth middleware, plugin-client composition, session handling, and client-side auth. Use when adding API routes, creating middleware, calling other plugins in-process, or integrating auth in routes and UI."
  - id: "everything-dev#cli-reference"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#cli-reference"
    for: "Quick reference for all bos CLI commands — flags, options, environment settings, and links to detailed guidance in related skills. Use when any bos command comes up or the user needs a CLI overview."
  - id: "everything-dev#code-style"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#code-style"
    for: "Code style conventions for everything-dev projects — component file naming (kebab-case, lowercase), CSS (semantic Tailwind only, no hardcoded colors), no comments in implementation, import/export conventions, and following neighboring file patterns."
  - id: "everything-dev#dev-workflow"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#dev-workflow"
    for: "Development workflow for everything-dev projects using bos dev, bos start, and the Module Federation runtime. Use when starting dev servers, debugging hot reload, or understanding the service-descriptor architecture."
  - id: "everything-dev#extends-config"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#extends-config"
    for: "How bos.config.json extends chains work, deep merge semantics, resolved config lifecycle, env-specific extends, and canonical field ordering. Use when debugging extends inheritance, configuring per-environment parents, understanding what dev writes vs publish writes, or reasoning about config merging."
  - id: "everything-dev#init-upgrade"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#init-upgrade"
    for: "bos init, bos sync, and bos upgrade workflows — template download, snapshot-based conflict detection, package version bumps, and how init/sync select and own files. Use when scaffolding new projects, syncing upstream changes, or upgrading framework packages."
  - id: "everything-dev#plugin-development"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#plugin-development"
    for: "Build, register, and deploy plugins within everything.dev. Covers the _template scaffold, contract/service/index pattern, database setup with Drizzle, bos.config.json registration, plugin UI/sidebar, and CLI workflow. Use when creating new plugins, adding database-backed routes, or deploying plugins to production."
  - id: "everything-dev#publish-sync"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#publish-sync"
    for: "Publish bos.config.json to the FastKV registry, sync from upstream, and upgrade workspace packages. Use when deploying, syncing, or managing runtime configuration across projects."
  - id: "everything-dev#registry"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#registry"
    for: "Read and write the FastKV config registry efficiently — key layout, namespace=signer semantics, integrity, and composing published runtimes into local bos.config.json. Use when publishing configs, composing another runtime's UI/host/api/plugins, or debugging why a published config doesn't resolve."
  - id: "everything-dev#super-app"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#super-app"
    for: "Build shared-host, shared-API super apps with tenant-specific UI composition. Use when setting up a base runtime plus custom tenant apps, configuring fixed-core multi-tenancy, reasoning about extends-based runtime lineage, or deciding what tenants can override today."
  - id: "everything-dev#talk-to-the-app"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#talk-to-the-app"
    for: "Work a running everything.dev app over its API without cloning it — MCP tools, REST/OpenAPI, oRPC RPC, plugin RPC, API-key authentication, and discovery endpoints. Use when an agent needs to read or write app data (registry, proposals, votes, auth session, AI chat) over HTTP, choose between MCP/REST/RPC surfaces, or debug authentication and refused calls."
  - id: "everything-dev#ui-integration"
    run: "pnpm dlx @tanstack/intent@latest load everything-dev#ui-integration"
    for: "Route creation, API client usage, auth client, SSR hydration, sidebar system, and the @/app module surface. Use when adding new UI routes, fetching data from the API, implementing auth flows, or customizing sidebar navigation."
<!-- intent-skills:end -->

# Agent Instructions

Operational guidance for AI agents working in **everything.dev** — the parent
platform repository. It holds the published framework packages (`everything-dev`,
`every-plugin`, `better-near-auth`), the universal runtime image, and the platform's
own app. It is **not** a generated child project.

This guide holds what an agent needs at hand: commands, rules and the places to
look. The reasoning lives in the book and the decision ledger, and this guide points
there instead of restating them.

- [The book](docs/book/README.md) — the manual: the model, authoring, running,
  publishing and trusting a runtime.
- [The ADR ledger](docs/adr/README.md) — why the platform is the way it is.
- [Agent docs](docs/agents/) — operating rules: testing, coding standards, Effect
  patterns, the deploy flow, the runtime map.
- [The documentation map](docs/README.md) — where every document lives and where new
  writing goes.

## Quick Reference

**Start an app:**

```bash
bos init        # Scaffold a child app from a published runtime (--extends/--domain/--overrides/--level/--no-interactive)
```

Never hand-write an app; hand-written apps have no sync baseline and `bos upgrade`
cannot update them cleanly. The two app shapes and the after-init extension
contract are decoded in the `everything-dev#init-upgrade` skill.

**Start Development:**

```bash
pnpm run setup   # One command from a fresh clone: install + prepare (self-healing toolchain + hooks) + generated types + a fast verify — idempotent, safe to re-run
pnpm run dev

# Pin individual service ports (only explicitly-passed flags persist — see ADR 0012)
bos dev --port 3100 --api-port 3101 --ui-port 3103 --auth-port 3102 --plugin-port-start 3110
```

A bare `pnpm install` skips lifecycle scripts (`ignoreScripts` in the workspace
config), so it does not run `prepare` — the first `pnpm run lint` then fails with
exactly the error `pnpm run setup` exists to prevent.

**Databases — PGlite only (ADR 0038/0044):** no docker-compose, no local Postgres.

- Each workspace persists to its own data dir (`pglite:.bos/db/<slug>` — `api/.bos/db/api`,
  `plugins/<id>/.bos/db/<slug>`, auth at `.bos/db/auth`), so concurrent projects never
  contend for a port. No `.env` is needed: `BETTER_AUTH_SECRET` is generated per run in dev.
- **One directory, one instance.** Two live PGlite instances never share a dir — they
  do not coordinate and silently corrupt committed data (issue #787). The driver refuses
  double-opens in-process and holds a cross-process lockfile on each data dir: a second
  process opening a held dir (e.g. a tool while `bos dev` runs) fails loud with the
  holder pid instead of corrupting it, and the lock is a kernel flock — a dead holder's
  lock is released by the OS, so the dir is immediately re-takable with no steal
  protocol (the formal model found the old hand-rolled steal's double-hold
  window; issue #1180) — PGlite itself takes no file lock on Node (upstream
  electric-sql/pglite#1106).
  `bos dev` preflight fails any same-dir composition, and the seed runner checks the
  shared PID registry. Stop the stack before pointing tools at its data dirs.
- **Production or a shared server:** write a real `postgres://` URL into `*_DATABASE_URL`
  in `.env`. A plugin's `*_DATABASE_URL` secret falls back to `API_DATABASE_URL` with
  `plugin_<slug>` schema isolation; auth keeps its own database.
- Boot migrations apply automatically. The `drizzle-kit` commands (`db:push`,
  `bos db studio`) do not take the migration lock and need a `postgres://` URL — their
  configs are static.
- Preflight migrates retired setups once: legacy `postgres://everythingdev:…` URLs,
  `.env` pins sharing the old `.bos/db` dir, and a scaffold-shaped `docker-compose.yml`
  (moved to `.bos/compose-retired/`).

**Dev/test isolation:** test suites load `.env.test` (generated by `bos dev`; every
`*_DATABASE_URL` maps to in-memory pglite) instead of `.env`. The regression env refuses
to run against dev data — override deliberately with `REGRESSION_ALLOW_DEV_DB=1`.

Bootstrap INFO logs (such as `[env] ... updated` port-drift lines) are hidden by
default; pass `--log-level info` (or set `BOS_LOG_LEVEL` / `DEBUG=1`). Warnings and
errors always print.

**Ports are allocated as one block (ADR 0012):** `--port N` → api `N+1`, auth `N+2`,
UI `N+3`, plugins `N+10+`, validated before anything spawns. A busy block moves and
says who holds the old one — drift is announced, never persisted, and restarts re-try
the preferred base, and `CORS_ORIGIN` in `.env.example` follows the resolved host port.
An explicitly pinned port that is occupied fails loudly instead of moving.
Test-spawned stacks never persist ports (`BOS_NO_PERSIST_PORTS=1`). A PID registry at
`~/.cache/everything-dev/pids.json` tracks running `bos dev` sessions.

```bash
bos ps                  # Tracked development processes (PID, role, ports, age)
bos kill                # SIGTERM the processes owned by the cwd (--all: every config dir; --signal SIGKILL: force)
bos status              # Project health check
bos config              # The resolved configuration
```

`bos kill` escalates SIGTERM → 5s → SIGKILL, reaps orphaned children of dead sessions,
and verifies the ports are actually free; new sessions adopt and reap orphans left by
dead same-project sessions at boot.

**Builds — the train is the build path:**

```bash
pnpm run build          # bos build — all workspaces (staleness-checked prerequisites first)
pnpm run build ui       # bos build ui — one target + fresh prerequisites
pnpm run deploy         # bos deploy — the deploy train
```

`pnpm run build <targets>` first gives every target's workspace dependencies fresh
dists, staleness-checked per member and cheap no-ops when fresh; failures are loud
(ADR 0022). Raw per-workspace builds (`cd ui && pnpm run build`) bypass the train and
are unsupported. Two resolution rules keep this safe (ADR 0018):

- **Bundler-configuration code resolves from source** — `every-plugin/build/ui` and
  `every-plugin/build/rspack` resolve `src` in every condition, so the config chain
  cannot go stale.
- **Shipped code resolves from dist** — runtime subpaths (`everything-dev/ui/auth`,
  `everything-dev/db`, …) resolve built dists, whose freshness the train guarantees.

**Dev overlays (`bos.dev.ts`):** authored config lives in `bos.app.ts` (published);
dev-only overrides live in `bos.dev.ts` — child-wins merged over the resolved config
when the environment is development, and never published. Each unit gets the pair.
The legacy `plugin.dev.ts` name is retired: dev servers and config factories fail loud
on it, and `bos upgrade` renames it (#920). The app root (the directory holding the
pair) is distinct from the pnpm workspace root — see ADR 0022 for the two-roots model.

**Sync and Publish:** `bos sync` was retired (#541) — syncing framework-owned files is
a phase of `bos upgrade`.

```bash
bos upgrade              # Check for new framework versions, update, then sync — TTY shows the plan first; --force skips it
bos upgrade --check      # Manual drift alarm: exit 1 when updates are available
bos lock                 # Freeze the resolved composition + sync baseline into bos.lock.json — commit it in an app repo; --check is the CI drift gate
bos clean                # Remove regenerable .bos state (logs, staging, caches) — --dry-run previews; never touches db, session, ports, deploy-state
bos manifest             # Show the resolved release manifest (--check adds the compat gate)
bos publish              # Re-publish the resolved config to FastKV (config-only; authored hand-edits merge over what's live)
bos deploy               # The deploy train (--smoke boots the pinned image against the published config before promoting)
```

**Publish → user:** what a deploy changes (hot UI bundles vs boot-frozen backends),
how the banner reaches open tabs, and every failure mode:
[the deploy flow](docs/agents/deploy-flow.md).

**One committed artifact (ADR 0047):** in an app repo, `bos.lock.json` beside
`bos.app.ts` is the only committed runtime state — the frozen composition (ADR 0042)
plus the sync baseline that `bos upgrade`'s conflict detection reads. Everything under
`.bos/` is local-only. The drift checks are `bos lock --check` (composition vs the
committed lock), `bos verify` (served bytes + attribution vs the pins —
[ADR 0046](docs/adr/0046-verification-spine.md)), and the sync conflict report (local
edits vs the template).

**Release manifest (ADR 0034):** an app records `release: "<framework-version>"` and
everything else derives from the resolved release manifest (the upgrade catalog, the
image ref, the sync source, the compat contract); the field absent means the latest via
`extends` — see [the book](docs/book/09-publishing.md). Three rules agents trip over:

- `ci.image` is removed — a deploy fails fast when an authored config sets it.
- Resolution is record-first: each release's full manifest is published once as its
  immutable `versions/<v>.json` record, so a pin whose record published resolves
  forever; a pin whose record never published fails loud (`bos upgrade` is the re-pin
  path). The offline `.bos/manifest.json` cache stands in only when a record read fails.
- Shared singletons are policed at every plane: each uploaded bundle's version manifest
  records the shared-singleton versions it embedded, the publish train refuses a build
  that disagrees with the release manifest, and the host raises
  `SharedSingletonSkewError` (mirrored by `bos mf check`'s UI gate).

## Architecture

This is the parent **Module Federation monorepo** for `everything.dev`. The host is in
this repository under `host/`. You may work across `/host`, `/ui`, `/api`, `/plugins`,
and `/packages`.

```
┌─────────────────────────────────────────────────────────┐
│                    Host (Server)                        │
│  - Hono.js + oRPC router                               │
│  - Runtime config loader (authored bos.app.ts)          │
│  - Module Federation host                               │
│  - every-plugin runtime                                │
└─────────────────────────────────────────────────────────┘
            ↓                ↓                ↓
┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
│       UI         │ │  Auth Plugin     │ │  API + Plugins   │
│  - React 19      │ │  - every-plugin  │ │  - every-plugin  │
│  - TanStack      │ │  - Better-Auth   │ │  - oRPC contract │
│  - Module Fed.   │ │  - NEAR SIWN     │ │  - Effect svc    │
└──────────────────┘ └──────────────────┘ └──────────────────┘
```

The host loads UI and API at runtime from URLs in the authored config (`bos.app.ts`),
published to the FastKV registry by `bos publish`/`bos deploy`. In production today,
the host still boots one base `RuntimeConfig` snapshot at startup, but it can resolve
tenant-specific UI overrides per request while keeping the server core fixed. The
runtime tiers (root, shared-host tenant, own-domain child, sandbox) are in
[the book](docs/book/01-the-model.md).

### Runtime Config

Authored configuration lives in `bos.app.ts` (committed) — the canonical form,
preferred over a legacy `bos.config.json` when both exist. The resolved config
materializes at `.bos/bos.resolved-config.json` (gitignored, never committed). The UI
reads `window.__RUNTIME_CONFIG__` to get account, gateway, API base URL, etc. The host
uses the same config to wire Module Federation remotes, auth, plugins, and SSR.

**What a `local:` target means across `extends` boundaries (#584):** a
`development: "local:<path>"` ref is workspace-relative — it resolves only in the repo
that declares the workspace. The authoring surface keeps it (that repo's own `bos dev`
needs it); the published payload strips it, so `extends` never hands a child a `local:`
ref.

Use these helpers from `@/app`:

- `getAppName()` — active runtime title (falls back to account)
- `getAccount()` — NEAR account from config
- `getRepository()` — repository URL from config
- `getActiveRuntime()` — active runtime info (accountId, gatewayId, title)
- `getRuntimeConfig()` — full client config

Tenant model and the fixed-core host rules (the detail lives in
[the book](docs/book/12-tenancy-and-direction.md)):

- `extends` is the lineage edge between runtimes; `account` is the tenant namespace
  root for the active runtime; `domain` is the public ingress. A runtime can extend
  another and still become a new tenant root on its own domain.
- The shared host boots once from one base runtime snapshot; a child runtime config
  must extend the active BOS runtime.
- A pinned child composes the **release composition** (ADR 0034): inherited remotes
  stamp at resolution with the authored release's pins — parent deploys move nothing
  the child's release does not name; `bos upgrade` is the release mover.
- Supported request-scoped overrides are `ui` and existing `plugins.<id>.ui`. Tenant
  SSR is gated per tenant by the `allowSsr` column; the host's BindingResolver reads
  permissions from the API's `GET /api/tenants/bindings` endpoint (cached for 30s).
- The code is in `host/src/services/tenant-runtime.ts`, `host/src/program.ts`, and
  `host/src/services/federation/`.

For full per-request host/plugin/auth/api swapping, see `docs/plans/` for design docs.

## Development Workflow

### Typical Session

1. `pnpm run dev` to start development
2. UI available at http://localhost:3003, API at http://localhost:3001, Auth at http://localhost:3002
3. Check `.bos/logs/` for process logs if issues occur
4. Use `bos kill` to clean up processes when done

**SSR:** dev sessions with local ui render through SSR — no flag needed;
`--no-ssr` opts a session out (web-only build + CSR shell); `--ssr` is a compat
no-op. Remote ui sessions keep the CSR shell (production does the same for
unpinned remotes) and say so in a startup notice.

**Seeding:** declare a `seed` block (`version`, `auth.ownerAdmin`, idempotent `steps`)
in `bos.app.ts` — `bos dev` seeds automatically before services spawn (marker-gated,
version-bump re-runs); production is explicit only: `bos seed --env production`.
See [the seed phase](docs/seed-phase.md).

### Debugging Issues

**API not responding:**

- Check `bos ps` to see if the API process is running
- Check `.bos/logs/api.log` for errors

**UI not loading:**

- Verify the host is running: `bos ps`
- Check the browser console for Module Federation errors
- Clear the browser cache and retry

**Type errors:**

- Run `pnpm run typecheck`
- Effect-rule diagnostics (floating effects, tag Self mismatches, …) come from
  `pnpm run lint:effect` — run it when `tsc` is clean but Effect lint flags something
- Ensure `api/src/contract.ts` is in sync with UI usage

### Self-Deployed Development

You do not need to wait for a PR to merge and run through CI/CD to see your changes in
production: publish your own config on-chain under your own NEAR account and run your
own host instance, all while inheriting the base platform via `extends`. Local dev
(`pnpm run dev`) needs no NEAR account. The step-by-step guide — account, publish key,
`bos deploy`, the universal image's environment variables — is
[Self-deployed production](docs/self-deploy.md).

## Code Changes

### Making Changes

- **Host Changes**: Edit `host/src/` when changing runtime resolution, auth wiring, SSR, proxying, or plugin mounting
- **UI Changes**: Edit `ui/src/` files → hot reload automatically
- **Plugin Changes**: Edit `plugins/<id>/src/` files → the dev adopt picks the rebuilt generation up without a restart (ADR 0051): the host reloads the in-process plugin and swaps the serving router, and the dev session replaces the plugin child
- **API / Auth Changes**: Edit `api/src/` or the auth plugin's backend → adopted live like plugins (ADR 0051 amendment, #1032): the host's dev adopt reloads the app slot and swaps the api cell, the session middleware, and `/api/rpc/auth` + `/api/auth/*`. The MCP tool LIST stays boot-frozen until a restart (tool calls follow the serving generation)
- **Documentation Changes**: Edit `docs/book/` for concepts and `docs/adr/` for decisions; link by repository path (the docs reader resolves it); run `pnpm run docs:check`
- **CLI/Scaffolding Changes**: Edit `packages/everything-dev/` when changing init/dev/publish flows or child-project scaffolding
- **New Components**: Create in `ui/src/components/ui/`, export from `ui/src/components/index.ts`
- **New Routes**: Create a file in `ui/src/routes/`; TanStack Router auto-generates the tree
- **UI ownership** (ADR 0023): `ui/src` splits into the **authored surface** you own — routes, lib, components, and the scaffolded-once `router.tsx` (router policy: notFound/pending/error components, query timings via `createQueryClient`) and `app.ts` (the `@/app` surface) — and the **generated stubs** (`*.gen.*`, gitignored, regenerated by `bos dev`/`build`/`typecheck`): never edit those

### Framework-owned files and the upstream-change protocol (ADR 0032)

The files carrying the `FRAMEWORK-OWNED` header (build configs, lib plumbing,
`drizzle.config.ts`, workflows — the inventory lives in
`packages/everything-dev/src/services/scaffold/ownership.ts`) are reconciled from the
parent template by `bos upgrade`: the template wins on the next sync, local copies are
backed up under `.bos/sync-backup/`, and same-version upgrades never touch them.

This repository *is* the framework home: changes here land via PR + changeset and flow
outward to children through the same sync. When the work is a **bug**, a **missing
capability**, or a **pattern improvement**, follow
[change placement](docs/agents/change-placement.md) — its first rule is that
sync-owned files are a contribution channel, not a fence.

The database seam (`src/db/**`) and each plugin's request-context schema
(`src/lib/context.ts`) are NOT framework-owned — they are scaffolded-once app surface,
free to swap (ADR 0033).

### Style Requirements

- Use semantic Tailwind classes: `bg-background`, `text-foreground`, `text-muted-foreground`
- No hardcoded colors like `bg-blue-600`
- No code comments in implementation
- Component file naming: lowercase kebab-case (`data-table.tsx`, `user-profile.tsx`)
- File/directory naming: kebab-case for all files and directories
- Follow existing patterns in neighboring files

Review-time rules — the write-once goal, type-safety patterns, the workaround protocol,
and the comment `KEEP`/`TODO` conventions — are in
[the coding standards](docs/agents/coding-standards.md).

### Adding API Endpoints

App-level routes live in the slim `api/` plugin shell; feature routes live in their
plugins. For the api shell:

1. Define in `api/src/contract.ts` — the oRPC route definitions and Zod schemas
2. Implement in `api/src/index.ts` — the `createPlugin` router
3. Use in UI via `apiClient` from `useApiClient()` in `@/app`

**Handler convention (required for new routes):** write handlers as Effect-native
`.effect(function* ...)` generators (see `plugins/_template/src/index.ts`) and access
services with `yield* Tag` — the tag must be exposed from the plugin's returned
`initialize` layer. Auth checks fail with `return yield* Effect.fail(errors.UNAUTHORIZED(...))`
or `errors.FORBIDDEN(...)` inside the generator, passing `message` as the template
does. Do not introduce new plain `.handler(async)` routes with inline `Context.get`
service access. `Context.get(context["effect/context"], Tag)` is reserved for streaming
(async-generator) handlers.

### Plugin Architecture

Business logic is organized into independent plugins loaded via Module Federation. A
plugin entry in the authored config can be **remote-only** (no `development: local:…`
key) — the host/API consume it via `pluginsClient` and HTTP, and types resolve from the
deployed manifest. Plugin source does not need to live in this repo.

- **`api/`** — Slim API shell: app-level routes + the DB layer
- **`plugins/registry/`** — Registry/discovery, FastKV app metadata (local in dev)
- **`plugins/_template/`** — Scaffold for creating new plugins
- **`plugins/auth/`** — Local auth plugin (Better-Auth, NEAR SIWN, organizations, API keys, passkeys)
- **`plugins/proposals/`** — Proposal lifecycle (local)
- **`plugins/votes/`** — Voting feed (local)
- **`plugins/ai/`** — OpenAI-compatible chat (local)
- **`plugins/docs/`** — Publishes the repository's markdown at `/docs`
- **`plugins/agent-connect/`** — Agent accounts on NEAR Intents

Each plugin is self-contained with its own:

- `contract.ts` — oRPC route definitions and Zod schemas
- `index.ts` — `createPlugin` with variables, secrets, context, router
- build and dev scripts (`every-plugin build` / `every-plugin dev`) — no bundler config;
  the framework composes the standard rspack stack from `package.json` (ADR 0002), and
  builds run through the `every-plugin` CLI (ADR 0003)

**Scoped resources**: `initialize` returns an Effect `Layer` — the runtime builds it
against the plugin's lifecycle scope, so scoped resources (database pools, repository
layers, caches, publishers) release when the plugin shuts down. Compose dependent layers
with `Layer.mergeAll(...).pipe(Layer.provide(dep))` and return the result. When a
service instance is needed outside the Effect context (as the auth plugin does for its
Better Auth instance), build it against the same scope with `buildScoped(tag, layer)` /
`buildScopedContext(layer)` from `"every-plugin"` — and still return a Layer. Do not use
`Effect.provide(Tag, Layer.effect(...))` for persistent dependencies — it creates a
transient scope that releases the resource immediately. Handlers access services via the
injected oRPC context: `yield* Tag` in `.effect()` generator handlers, or
`Context.get(context["effect/context"], Tag)` in plain async and streaming handlers.
Services use `Context.Service<Self, Shape>()("id")` class tags (Effect 4 removed
`Context.Tag`). `shutdown` is gone — teardown lives in Layer finalizers. To expose
services to the host (outside oRPC), set `servicesTag` on the plugin definition.
Patterns: [Effect patterns](docs/agents/effect-patterns.md).

### Plugin Client (pluginsClient)

The API plugin receives typed entries for all other plugins via
`createPlugin.withPlugins<PluginsClient>()` — each entry carries `{ client, router }` (a
client factory plus the raw implemented router for cross-plugin merging), enabling
in-process composition without HTTP roundtrips.

**Two-phase loading**: the host loads non-API plugins first (Phase 1), creates a
`pluginsClient` map, then loads the API with that map injected (Phase 2). The host is
generic — no plugin-specific code.

**Generated types**: `api/src/lib/plugins-types.gen.ts`, `api/src/lib/auth-types.gen.ts`,
`ui/src/lib/api-types.gen.ts`, and `ui/src/lib/auth-types.gen.ts` are generated by
`bos types gen` from the authored config. The same run emits the **runtime map** —
`.bos/generated/runtime-map.json` + `ui/src/lib/runtime-map.gen.ts` (the composition
inventory: ui sources, backends with remote versions + contract hashes, mounts, owned
routes, shadowed claims). These files are gitignored and regenerated by `bos typecheck`
(which generates first), `bos dev`, `bos build`, and `bos plugin add`/`bos plugin remove`
— `pnpm run typecheck` is self-sufficient. Route/service ownership questions ("who owns
`/settings`?", "which auth-plugin version is composing?") are answered from
[the runtime map](docs/agents/runtime-map.md) — never by grepping `node_modules`.

Plugin types resolve in two ways: `local:plugins/<name>` reads `src/contract.ts` from
disk; a remote URL fetches the bundled types from the deployed plugin manifest. If you
hand-edit the authored config, run `bos types gen` or restart `bos dev`.

**Contract declarations** (the per-plugin `types/contract.d.ts` published in
`plugin.manifest.json`) are regenerated by `every-plugin build`/`deploy`/`dev` whenever
`src/contract.ts` is newer than the emitted file (patched TS 7 binary, explicit flags,
no config file); `every-plugin types` forces it. There is no `tsconfig.contract.json`.

## Parent vs Child

This repo is the parent platform, not a generated child project.

- Prefer changing `host/` and `packages/everything-dev/` when the request is about runtime resolution, domain routing, config loading, CLI behavior, or scaffolding.
- Prefer changing child project repos when the request is about project-specific content, shell navigation, or app-specific plugin composition.
- Do not assume the host is remote-only or out of tree; that is true for many child repos, not for this one.

## Changesets

**When to add a changeset:**

- Any user-facing change (features, fixes, deprecations) to the publishable framework packages (`packages/*`)
- Breaking changes
- Skip for: docs-only changes, internal refactors, test-only changes

**Release-capture rule (#572):** a changeset written against `everything-dev` means "cut
a release including everything merged so far" — it is the release lever, not a
per-package changelog entry. Small changes ride continuous deploys and are swept up by
the next release. Private workspaces (`host`, `ui`, `api`, `plugins/*`) are
changesets-ignored and never version; a CI guard (`scripts/changeset-guard.mjs`) rejects
changesets naming only private workspaces.

**Children have no changesets.** `bos init` scaffolds no `.changeset/` and no
`version`/`release` scripts, and child package versions feed nothing mechanically — the
deploy pipeline is content-addressed end to end.

**Create changeset:**

```bash
pnpm run changeset
# Follow prompts to select packages and describe changes
```

**Release flow — one train owns `main` (#575):**

- `release.yml` has one role: on every push to `main` with pending changesets it
  opens or updates the `chore: version packages` PR. It never publishes.
- **The version PR is the release lever and merges by hand.** Merging it is an ordinary
  push to `main`, which the deploy train classifies as a release because npm owes the
  new version. Automation must not merge it: auto-merge with `GITHUB_TOKEN` performs
  the merge as `app/github-actions`, GitHub's event-recursion guard swallows that
  token's push events, and the release silently strands until an unrelated merge fires
  the workflow (the Nov-03 stranding). Parking a release = leaving the version PR
  unmerged.
- `deploy.yml` is the train: gate → owed-work (the release decision, read from the npm
  registry and the FastKV pointer) → regression (release legs only) → npm (only when
  owed, only after the regression is green) → image (pushed before anything is
  published) → `bos deploy --smoke` → post-train invariant → skill-drift dispatch. The
  stage-by-stage account is "The single train" in `.github/workflows/README.md`.
  Recovery is re-dispatch from `HEAD`; every leg is idempotent.
- **Prerelease mode never consumes changesets.** While `.changeset/pre.json` is active,
  pending changesets roll into each rc (hundreds may sit in `.changeset/` — expected);
  they are consumed only when the stable release exits pre mode. Between version-PR
  merges, deploys run `main` code under the released `frameworkVersion`: the deploy
  classifies as non-release and no manifest keys or version image tags move.
- **Image tags** mirror `computeImageTags`/`conditionImageTags` in
  `packages/everything-dev/src/services/deploy/image.ts`: on release legs `latest` is
  held during prereleases (so `:latest` keeps serving the last stable image) and `:rc`
  tracks the prerelease train; non-release deploys push the `sha-<short>` tag alone, so
  version tags stay append-only.
- **Deploy's preflight npm gate** waits for a missing version to reach npm (bounded,
  15-minute budget) instead of refusing in the registry-propagation window; a timeout
  keeps the fail-loud ship-ahead-of-registry refusal.
- **Smoke before promote:** `bos deploy --smoke` boots the pinned image identity-driven
  against the just-published config (health/SSR/OpenAPI, in-image `mf check`, the
  platform-manifest self-description) and only a green smoke promotes to Railway
  (pull-only, image-backed; the train repoints the service to `ref@sha256:<digest>` —
  a workspace-scoped `RAILWAY_API_TOKEN` is required, ADR 0021). A red smoke rolls the
  config back to the previous FastKV snapshot before failing, so the
  new-config/old-image window never survives the run. Nothing is committed back — the
  runtime fetches the published config from FastKV. Without a pre-pushed digest (local
  runs) `bos deploy` still builds and pushes the image itself when docker is available.
- **Generated child repos** have a simpler flow: their CI runs `bos deploy`; the image
  ref derives from the platform release manifest (`release:`), the Railway leg repoints
  the service to that pin and redeploys, and the smoke gate boots the pinned digest
  when the consumer-deploy `smoke` input is set.

## Testing & Quality

**Local hooks (T0):** `pnpm run setup` installs lefthook — Biome checks staged files on
commit; `typecheck` + `lint:effect` + `lint:comments` run on push. Bypass deliberately
with `LEFTHOOK=0 git push`; CI still gates the PR.

**Test tiers:** the full regression matrix runs only where a decision is made — in the
deploy train's release gate and nightly on the main tip — never per-PR. See the tier
table in [the testing doctrine](docs/agents/testing.md).

**Before committing:**

```bash
pnpm run test        # ui, api, host e2e and the three framework packages (plugin suites and tests/regression run through their own scripts)
pnpm run typecheck   # Type check all packages (TS 7 native; regenerates types first)
pnpm run lint        # Biome format/style + Effect rules (lint:effect) + the comment budget (lint:comments)
```

Host tests specifically use vitest via the workspace script:

```bash
pnpm --filter host test    # NODE_ENV=production vitest run
```

Always use `pnpm run test` / `pnpm --filter host test` — never a bare `vitest` without
the workspace's NODE_ENV pin. When to write a test, which layer, and the test value
rules (no tautology tests; prefer browser specs for user-observable behavior): [the
testing doctrine](docs/agents/testing.md).

## Effect DevTools

The repo standardizes on the Effect v4 dev toolchain:

- **TypeScript 7 (native, Go port) + Effect LSP** — `typescript` is `^7` in the catalog.
  `@effect/tsgo` is a root devDependency; `prepare` runs
  `effect-tsgo patch --oxlint`, which patches the native `tsc` and Oxlint with Effect
  diagnostics (and `pnpm run setup` runs `prepare`). Every workspace tsconfig enables
  the language-service plugin with `diagnostics: false` (Oxlint reports Effect rules to
  avoid duplication; `tsc --noEmit` still surfaces them as regular TS diagnostics).
- **Effect lint** — `pnpm run lint` = Biome (format/style) + `pnpm run lint:effect`
  (`oxlint --type-aware`, Effect rules from `@effect/tsgo`'s recommended preset in
  `.oxlintrc.json`; CI runs the same script) + `pnpm run lint:comments`. "Effect parity"
  rules that demand rewriting imperative code (`node-builtin-import`, `async-function`,
  `global-console`, `process-env`, `global-date`, `global-fetch`, `new-promise`,
  `crypto-random-uuid`, `global-timers`, `global-random`) are intentionally off — this
  is a mixed Effect/non-Effect codebase. Note `node-builtin-import`, `async-function`,
  and `new-promise` have no `-in-effect` variants in the preset, so turning them off
  removes even in-Effect coverage for those. Rules that are **errors** must be fixed in
  code, not suppressed.
- **Toolchain self-heal** — `scripts/ensure-effect-toolchain.mjs` (called by `prepare`
  with `--as-prepare`, and ahead of the pre-push typecheck and Effect lint) no-ops when
  the vendored clone and the patch markers are healthy,
  repairs locally otherwise — and on CI runners when invoked with the flag — and fails
  loud with `pnpm install && pnpm run prepare` when a CI hook hits a network repair it
  must refuse.
- **CI** — because CI installs with `--ignore-scripts`, the `lint-and-typecheck` job
  runs `pnpm run prepare` explicitly before lint/typecheck.
- **Lockstep** — `oxlint` and `oxlint-tsgolint` are version-locked to `@effect/tsgo`
  (e.g. tsgo 0.45.0 supports exactly oxlint 1.81/1.82 and oxlint-tsgolint 7.0.2001).
  Bump all three **together** (the Renovate rule groups them); a PR bumping one alone
  breaks the `prepare` patch and must be rejected.
- **Editor** — install the Effect VS Code/Cursor extension
  (`effectful-tech.effect-vscode`, recommended in `.vscode/extensions.json`) for fiber
  inspection and pause-on-defect. The language service requires the **workspace**
  TypeScript version, not the editor-bundled one.
- When adding Effect code, follow the enforced conventions: `Context.Service<TagName, Shape>()`
  tags; `return yield* new SomeTaggedError({...})` for definitive failure exits inside
  `Effect.gen` (tagged errors are yieldable directly; `Effect.fail` is reserved for
  plain/untagged errors).

## Vendored Repositories

This project vendors the Effect v4 monorepo (the tag matching the `effect` catalog pin)
under `repos/effect` as a **gitignored local clone**, restored by `pnpm run prepare`
(safe to re-run; skips the clone when it exists).

- Treat `repos/effect` as **read-only reference material**: never edit it, never import from it — application code imports from package dependencies.
- Read `repos/effect/LLMS.md` before writing Effect code; for idiomatic v4 patterns treat `repos/effect/packages/effect/src` and its tests as the source of truth over documentation or web search.
- The vendored clone is **read-only reference material** (`LLMS.md`, the Effect source of truth) — nothing in the lint or typecheck toolchain resolves from it: `oxlint-tsgolint` is an npm package, and the patched binaries ship as prebuilt artifacts inside `@effect/tsgo-<platform>-<arch>` (verified 2026-11-29: the `effect-tsgo patch --oxlint` patcher has zero references to the unpublished `@effect/oxc`). Deleting `repos/` without re-running `prepare` only loses the reference material; `pnpm run lint` still works.
- Bumping the `effect` catalog pin means moving the clone: `git -C repos/effect fetch --tags && git -C repos/effect checkout effect@<new-tag>`, or delete `repos/` and re-run `prepare` (adjust the tag in the `prepare` script).
- Pattern references live in [Effect patterns](docs/agents/effect-patterns.md).

## TypeScript configuration (TS 7)

Parent-owned workspace tsconfigs (`host/`, `packages/*`) extend the root
`tsconfig.base.json` (strict flags, `module`/`target` ESNext, `moduleResolution: bundler`,
and the `@effect/language-service` plugin entry). **Scaffolded tsconfigs** — `ui/`,
`api/`, `plugins/*` — are copied verbatim into generated child projects by `bos init`
and `bos upgrade`, so they must stay **self-contained** (no `extends` into the parent
repo; the child has no parent base file). Rules that keep the repo TS 7-compatible:

- **`extends` does not merge arrays** — a child that declares its own `plugins` or `types` array replaces the base's entirely. Parent-owned tsconfigs must not redefine `plugins`; `types` is intentionally per-workspace (TS 7 no longer auto-includes `@types/*`, so every workspace that touches Node globals declares `"types": ["node"]` explicitly).
- **`baseUrl` is removed in TS 7** — never use it; `paths` entries resolve relative to the tsconfig file.
- **Emitting configs** (`outDir`/`emitDeclarationOnly`) must set an explicit `rootDir` — TS 7 no longer infers the common source directory — and an explicit `types`. Emitting configs must not use `paths` that point at sibling workspaces' **sources** (pulls files outside `rootDir`); resolve sibling packages through their `exports` map / built declarations instead. Source-mapped `paths` are only allowed in `noEmit` typecheck configs.
- **Stray build artifacts are guarded** — `scripts/stray-artifacts-guard.mjs` (CI, after the lint-and-typecheck builds) fails on untracked declaration/JS files appearing in any `src/` tree. If the guard trips, fix the emitting build step, then `git clean` the files (#923).
- A prototype tree that a plan creates under `docs/plans/prototypes` pins its own TypeScript 5 and is exempt.

## Common Patterns

### Authentication Check (UI)

Routes that require a session live under `ui/src/routes/_authenticated/`; the layout
`ui/src/routes/_authenticated.tsx` carries the gate and children inherit it:

```typescript
import { createFileRoute } from "@tanstack/react-router";
import { requireSession } from "@/app";

export const Route = createFileRoute("/_authenticated")({
  beforeLoad: requireSession,
});
```

Admin routes live under `_admin/`. A plugin cannot ship a route that escapes its mount's
gate — the host owns the route graph (ADR 0008).

The auth client is never constructed ad hoc: `everything-dev/ui/auth` owns the factory.
On the browser there is exactly one client — `authClient()` from `@/app` (a page
singleton); components read the same instance with `useAuthClient()`, which the router
context carries (request-scoped on the server, the singleton on the client).
`authClientFromContext` is the framework-internal plumbing those routers mint through —
not an app surface.

### Server-side auth in a handler

```typescript
createRouter: (builder) => ({
  list: builder.list.effect(function* ({ input, context, errors }) {
    if (!context.userId) return yield* Effect.fail(errors.UNAUTHORIZED());
    const votes = yield* VotesService;
    return yield* votes.list(input, context.userId);
  }),
}),
```

For declared middlewares, `createAuthMiddleware` from `everything-dev/api` returns
oRPC middlewares — `requireAuth`, `requireAuthOrApiKey`, `requireRole`, `requireAdmin`,
`requireOrganization`, `requireOrgRole`, `requireApiKey`, `requirePermission(resource, action)`.
They narrow the request context (no non-null assertions needed) and compose with
`.use()` only when given the handler context's type explicitly:

```typescript
import { createAuthMiddleware } from "everything-dev/api";

const { requireAuth, requireAdmin } = createAuthMiddleware<YourHandlerContext>(builder);
```

(`YourHandlerContext` is the plugin's handler-context type — see how
`plugins/auth/src/handlers/admin-users.ts` passes its own.)

None of them gate on organization status — approval is application policy, not auth.
Pass an optional Zod schema for org metadata: `createAuthMiddleware(builder, { orgMetaSchema })`.

### API Client Usage

```typescript
import { useApiClient } from "@/app";

function MyComponent() {
  const apiClient = useApiClient();
  const { data } = await apiClient.ping();
  const { data: apps } = await apiClient.registry.listRegistryApps({ limit: 24 });
}
```

Query options are built only in `ui/src/lib/queries/*` modules (one per domain, keys on
a domain query-keys object) — routes and components consume factories
(`useQuery(thingsListQueryOptions(apiClient))`), never inline `useQuery({...})` literals.
One-off `useMutation` calls may stay inline; shared ones get factories beside their queries.

### App Name in UI

```typescript
import { getAppName } from "@/app";
import { useClientValue } from "@/hooks";

// In a component (client-side only)
const appName = useClientValue(() => getAppName(), "app");

// In a head() function (server-side, from loaderData)
const { runtimeConfig } = Route.useLoaderData();
const appName = getActiveRuntime(runtimeConfig)?.title ?? getAccount(runtimeConfig);
```

### Gasless writes: session gas keys first, relayer fallback

Two sponsorship models share one funded account — the ephemeral relayer account. As
the **Sponsor** it funds Session Gas Keys; as the **relayer** it submits signed NEP-366
delegate actions. See ADR 0017 and the "Gasless transactions" vocabulary in `GLOSSARY.md`.

- **Relayer (NEP-366).** Configured by `siwn.relayer.<network>` with
  `whitelistedContracts`, `maxGasPerTransaction` and `maxDepositPerTransaction`. Without
  an `accountId` it runs in **ephemeral mode**: on first startup the server generates an
  ED25519 keypair per network, derives its implicit account, and encrypts the private
  key with `BETTER_AUTH_SECRET` (HKDF-SHA256 → AES-256-GCM) into the `relayerKey` table —
  the same keypair recovers on every restart. **Fund that account with NEAR**: it pays
  gas for relayed delegates and for gas-key top-ups. Explicit mode: set the network's
  `accountId` and the matching secret, `NEAR_RELAYER_PRIVATE_KEY_MAINNET` or
  `NEAR_RELAYER_PRIVATE_KEY_TESTNET`. Routes: `POST /v1/near/relay`,
  `GET /v1/near/relay-status/{txHash}`, `POST /v1/near/relayer-info` (account, mode,
  balance), `GET /v1/near/relay-history`.
- **Session gas keys (NEP-611, primary by design).** Configured by
  `siwn.sessionGasKey.<network>`. The client, the browser key store (IndexedDB, per
  `network:account` — nothing server-side) and the routes ship in `better-near-auth`
  (`gas-key-client.ts`, `gas-key-store.ts`); a wallet qualifies when its manifest
  advertises `gasKeys`. With a gas key installed, the browser signs platform writes
  locally (`sendWithGasKey`) — no relayer on the hot path. The core UI does not yet
  expose the opt-in.
- **Protocol rules:** a gas key cannot sign NEP-366 delegate actions, and
  `WithdrawFromGasKey` is refused inside a delegate — the two paths never compose.
  Deleting a gas key **burns** any remaining balance (`DeleteKey` refuses above 1 NEAR),
  so drain with `WithdrawFromGasKey` before deleting. A cleared browser cache means a
  new key is bootstrapped.

The legacy sub-account relayer-FCAK config (`addRelayerFCAK`/`relayerFCAK`) was removed;
session gas keys are the only key-sponsorship mechanism. The wallet connector is
`@hot-labs/near-connect`, installed from the gas-key-capable fork pinned in the
workspace catalog.

### Custody publish (publish.auth = "custody")

`bos login --custody` registers an OutLayer Agent Custody wallet (TEE-held keys, one per
user and NEAR network, stored encrypted in the auth plugin's `custody_wallet` table and
re-fetchable on every re-login). The wallet's implicit hex account is the deploy's
**machine identity**: under `publish.auth = "custody"` the authored config's `account`
must equal `custodyWallet.nearAccountId`, and the FastKV write is submitted through
OutLayer's coordinator (`/wallet/v1/call` → `__fastdata_kv`). Same ADR 0001 semantics as
every other signing path: the write is action-indexed, a chain-side execution revert
(`onchain_tx_failed`) still counts as submitted, and the FastKV read-back stays the
authoritative check. The coordinator charges prepaid gas against the wallet's own
balance (`wallet_underfunded` at 402 carries the exact cost) — fund it via the OutLayer
dashboard link surfaced at login, in the deploy preflight (a non-throwing balance probe
fails the deploy before the build train with the funding link), and in publish errors.
When the `outlayer` CLI is on PATH, `bos login --custody` also links the wallet into it
(`outlayer login <network> --wallet-key`), so one login serves both toolchains;
`bos logout` deliberately leaves outlayer credentials alone. The same `wk_` credential
pays for agent compute (payment keys, connectors); no binding to the user's named
account is ever created.

## Security

### Shared Singleton Trust Model

Module Federation shares React, TanStack Query, TanStack Router, and Sonner as singletons
across remotes (ADR 0037 — the Toaster lives in the core ui, so remotes must resolve the
same sonner instance for their `toast()` calls to render). A compromise of these packages
affects all remotes simultaneously. Defense:

- **Catalog pinning** — versions are locked in the `pnpm-workspace.yaml` catalog. Bump versions deliberately, not reactively.
- **Renovate `minimumReleaseAge`** — 3 days general, 5 days for `@tanstack/*`. Malicious versions detected within hours are blocked from auto-merge.
- **Minor bumps never automerged** — supply chain attacks typically ship as minor version bumps. All minor updates require manual review.

### Dependency Security

- **Renovate** manages dependency updates for this parent repo (not Dependabot). Config: `.github/renovate.json`. New generated child repos do not scaffold that config by default.
- **`--ignore-scripts`** — all CI workflows use `pnpm install --frozen-lockfile --ignore-scripts`. Lifecycle scripts (the TanStack attack vector) never execute during install.
- **Renovate `vulnerabilityAlerts`** — enabled in `.github/renovate.json`, opens PRs for dependencies with known vulnerabilities.
- **`pnpm audit`** runs in `ci.yml` on pull requests and manual dispatch. It fails the build on critical/high findings only when the `AUDIT_STRICT=true` GitHub secret is set; otherwise it emits a warning.
- **GitHub Actions pinned to commit SHAs** — all `uses:` references are SHA-pinned to prevent tag-hijacking attacks (e.g. tj-actions).

The policy and the reporting channel are in [SECURITY.md](SECURITY.md).

### Supply chain incidents and CI hygiene

If a dependency is compromised: the catalog pin protects every remote at once (one
version secures everything); a compromised remote is contained by updating its URL in
the authored config and publishing (no host rebuild); the published config is
auditable on chain (`apps/<account>/<gateway>/bos.config.json`); and remotes run in
separate processes, so a compromised UI dep cannot reach API database secrets or auth
keys. The reporting channel and the response policy are in [SECURITY.md](SECURITY.md).

When writing or reviewing a workflow: no `pull_request_target` (the "Pwn Request"
cache-poisoning pattern); secrets scoped to individual steps, not job-level env;
`id-token: write` only where explicitly needed; `permissions:` set to the minimum on
every workflow.

## Troubleshooting

**Process won't start:**

```bash
bos kill        # Kill all tracked processes
pnpm run setup  # Ensure dependencies and toolchain
pnpm run dev    # Restart
```

**Module Federation errors:**

- Check the config URLs (authored config / FastKV) are accessible
- Verify shared dependency versions match in package.json
- Clear the browser cache

**Browser regression tests time out on `page.waitForURL` after clicking a `<Link>`:**
TanStack Router uses client-side navigation (`history.pushState`). `page.waitForURL`
defaults to `waitUntil: "load"`, which never fires for client-side nav and produces a
10 s `TimeoutError` even though the URL already matches. Always pass
`{ waitUntil: "commit" }` (or `{ waitUntil: "domcontentloaded" }`) when waiting for a
route change triggered by a TanStack `<Link>` click.

**Browser regression tests break when interface text changes:**
Prefer `data-testid` over `getByRole("heading", { name: ... })` / `getByText("...")`
selectors for interface text (page headings, buttons, links in nav/sidebar/forms). The
convention:

- `<PageHeader headerTestId="<page>.heading">` — page h1 region
- `<SectionHeader sectionTestId="<section>">` — section h2 region
- Interactives: `data-testid="<area>-<purpose>"` (e.g., `settings-tab-api-keys`, `near.signin-button`, `account.signout-menuitem`, `sidebar-nav-my-node`).

See `tests/regression/browser/specs/settings-api-keys.spec.ts` for examples.

**Plugin fails to load with `ModuleFederationError` / `__webpack_modules__[e].call`:**

- The plugin's deployed `mf-manifest.json` may report a `metaData.pluginVersion` older than the host's. Each plugin bundle is built against a specific `@module-federation/runtime`; the host and each plugin must agree on that version, and the plugin's bundle must provide every `shared[]` dependency the host requires (`requiredVersion: ^X.Y.Z`).
- Run `bos mf check` to see which plugin is behind. Redeploy it via `cd plugins/<key> && bos plugin publish <key>` (the same train as `bos deploy`, scoped to the one plugin: preflight → build → upload → version-manifest pin → FastKV publish; or `bos deploy` from the repo root), then re-run `bos mf check`.
- See the `everything-dev#publish-sync` skill for the full failure mode and the recovery workflow.

**Database issues:**

```bash
pnpm run db:push     # Push schema changes (needs a postgres:// URL)
bos db studio        # Open Drizzle Studio
```

## Environment

- `bos.app.ts` — the authored runtime configuration (committed)
- `.env` — optional. Secrets only (see `.env.example`); the zero-config defaults need none.

Key ports: 3003 — UI dev server, 3001 — API dev server.

## Agent communication surface

The host exposes several surfaces for programmatic agent access:

| Surface | Endpoint | Auth | Use |
|---------|----------|------|-----|
| MCP | `POST /api/mcp` | `x-api-key` header or session cookie | MCP clients — auto-generated tools from the OpenAPI spec, stateless Streamable HTTP transport |
| REST/OpenAPI | `GET/POST/... /api/{path}` | `x-api-key` header or session cookie | Standard REST; Scalar docs at `GET /api`, spec at `GET /api/spec.json` |
| oRPC RPC | `POST /api/rpc/{procedure}` | `x-api-key` header or session cookie | Typed JSON-RPC for all API procedures |
| Plugin RPC | `POST /api/rpc/{plugin}/{procedure}` | `x-api-key` header or session cookie | Per-plugin RPC (e.g. `/api/rpc/auth/getSession`) |
| MCP discovery | `GET /.well-known/mcp.json` | None | JSON descriptor with server name, endpoint, and auth scheme |

### Authentication for agents

Every API surface — including MCP `tools/list` — requires a session or API key;
anonymous requests get `401`.

1. Sign in with your NEAR wallet (SIWN) at the website — or run `bos login` from a machine with a browser (credentials persist in `.bos/session.json`, gitignored).
2. Navigate to **Settings → API Keys** at `/settings/api-keys`.
3. Create a new key — the full secret (`api_...`) is shown once. Copy it immediately.
4. Pass it on every request: `x-api-key: api_your_key_here`

The `x-api-key` header works for all API surfaces. The session middleware resolves the
key via Better Auth `getContext()`, populating `context.apiKey` with
`{ id, name, permissions }`. The deep-dive brief agents load on any auth refusal is the
`everything-dev#talk-to-the-app` skill.

### MCP tool generation

The MCP server (`host/src/services/mcp.ts`) registers an `McpRegistrar`
(`@orpc/mcp`) over the composed API router. The base API router composes all
plugin routes via `pluginsClient`, so every API operation — including auth,
NEAR SIWN, relay, and API key management — becomes an MCP tool. Auth context is
handed to each tool call per request: the route stores it in a `WeakMap` keyed
on the request, and the MCP handler resolves it and attaches the serving
generation's effect context. Tool calls follow the live serving cell, the same
way `/api/rpc` does (#1141).

### Agent entry points (URL-served)

- `/llms.txt` — LLM overview (links to `/skill.md`)
- `/skill.md` — full agent skill prompt (two modes: talk via MCP, clone & modify)
- `/skill` — HTML rendering of skill.md
- `/.well-known/mcp.json` — MCP discovery descriptor
- `/docs` — the documentation map: what the repository is and where every document lives (`docs/README.md`)
- `/docs/book` — the manual, by concept (ADR 0055); `/docs/adr` — the decision ledger. The docs read API (`/api/docs`, `/api/docs/{slug}`) serves both as raw markdown
- `/api` — Scalar OpenAPI docs
- `/api/spec.json` — OpenAPI JSON spec

## Agent skills

Skills live in two places: `.agents/skills/` (the installed set, tracked by
`skills-lock.json`, plus the repo-authored `everything-dev-app` and `fastkv-registry`)
and `packages/*/skills/` (the task walkthroughs published at `/skills` and indexed by
the TanStack Intent table at the top of this file).

- **Issue tracker** — issues live on GitHub. The conventions, the spawn gate to run
  before starting work on an issue, and the wayfinding operations are in
  [the issue tracker doc](docs/agents/issue-tracker.md).
- **Triage labels** — five canonical roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`): [triage labels](docs/agents/triage-labels.md).
- **Domain docs** — `GLOSSARY.md` for vocabulary, `docs/adr/` for decisions, `docs/plans/` for plans: [domain docs](docs/agents/domain.md).
- **Workflow skills** — the Matt Pocock set (`.agents/skills/`): `/grill-with-docs`, `/implement`, `/code-review`, `/tdd`, `/diagnosing-bugs`, `/wayfinder`, `/improve` (writes plans under `docs/plans/`), and `/everything-dev-app` for orientation in child repos. The flow map is in `.agents/skills/ask-matt/SKILL.md`. Run `/setup-matt-pocock-skills` before first use.
- **Design & motion skills** — the Emil Kowalski set: `/emil-design-eng` (umbrella), `/mobile-native`, `/apple-design`, `/animate`, `/find-animation-opportunities`, `/improve-animations`, `/review-animations`, `/pick-ui-library` (explicit invocation only), `/ask-sonner`, `/animation-performance`, `/animation-vocabulary`, `/break-ui`. Note: this repo's own `/prototype` skill (build a throwaway prototype to answer a design question) takes precedence over Emil's same-named skill; Emil's `animate-expo` and `write-swift` are deliberately not installed.

## Shell working directory

The agent shell persists its cwd — it stays at the repo root. Use **relative paths** and
omit the workdir parameter; the absolute repo path is long enough that re-typing it per
call invites transcription errors.
