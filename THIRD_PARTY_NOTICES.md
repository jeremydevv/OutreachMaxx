# Third-party notices

## Data

- Institution names, country codes and domains are selected from [Hipo’s university domains list](https://github.com/Hipo/university-domains-list) under its [MIT license](src/renderer/src/spaces/catalog/Hipo-LICENSE.txt).
- Place names and regional codes come from the [GeoNames geographical database](https://www.geonames.org/), distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). OutreachMaxx filters, groups, sorts and deduplicates the city, administrative region and country tables for local autocomplete. The transformations are in [scripts/spaces-catalog.mjs](scripts/spaces-catalog.mjs).

## Desktop and website

[React](https://github.com/facebook/react), [Phosphor](https://github.com/phosphor-icons/react), [Lucide](https://lucide.dev/) and [IBM Plex](https://github.com/IBM/plex) are used under their respective [licenses](resources/licenses/Interface.txt). Provider names and marks identify their services. Their inclusion does not imply endorsement.

The native desktop uses [Tauri](https://github.com/tauri-apps/tauri), [Node.js](https://nodejs.org/) and [TanStack Virtual](https://github.com/TanStack/virtual). See `runtime/NODE-LICENSE` and `runtime/resources/licenses` in the native package for the runtime and interface notices.

[Electron](https://github.com/electron/electron) distributions include Electron and Chromium notices. The desktop application packages the [OpenAI Codex](https://github.com/openai/codex) executable for its app-server interface under [Apache 2.0](resources/licenses/Codex-APACHE-2.0.txt).

Builds with local inference include the [llama.cpp](https://github.com/ggml-org/llama.cpp) runtime and its license. Model weights are separate downloads. See the [model catalog](src/main/models/catalog.json) for upstream projects and versions. The terms of each model apply separately.

Dependency versions are recorded in the [desktop](package-lock.json), [website](website/package-lock.json), [Go](native/reach/go.mod) and [Rust](native/reach/evidence/Cargo.lock) dependency files. These notices cover third-party material only.
