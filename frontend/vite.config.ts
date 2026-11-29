import { defineConfig, type HtmlTagDescriptor, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'

import siteConfiguration from './.figma/make/site.json' with { type: 'json' }


function viteListener(host: string | undefined, port: string | undefined) {
  return { host: host || '0.0.0.0', port: parseInt(port || '8443') }
}

// Vite config — https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // .figma/make/deploy-preview passes `--mode development` for cached-preview builds.
  const emitSourcemaps = mode === 'development'
  const { FIGMA_PUBLIC_URL, FIGMA_DEV_SERVER_HOST, PORT } = process.env
  const listener = viteListener(FIGMA_DEV_SERVER_HOST, PORT)
  const base = FIGMA_PUBLIC_URL ? FIGMA_PUBLIC_URL + '/' : '/'

  return {
    base,
    build: {
      sourcemap: emitSourcemaps ? 'inline' : false,
      minify: !emitSourcemaps,
    },
    plugins: [
      react(),
      tailwindcss(),
      figmaSiteConfiguration(siteConfiguration),
      figmaErrorOverlayReplay(),
      figmaReactRefreshBoundaryFallback(),
      figmaMakeKitPlugin({ storiesGlob: '/src/**/*.stories.{ts,tsx,js,jsx}' }),
      figmaLinkedPackageSourcemaps(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    server: {
      ...listener,
      strictPort: true,
      // Tool files are separate from application source and must not trigger preview updates.
      watch: {
        ignored: ['**/.figma/**'],
      },
    },
    preview: {
      ...listener,
    },
  }
})

type FigmaSiteConfiguration = {
  title?: string
  description?: string
  language?: string
  robots?: {
    index?: boolean
  }
  icons?: {
    icon?: string
  }
  openGraph?: {
    image?: string
  }
  analytics?: {
    googleAnalyticsId?: string
  }
  customScripts?: {
    headStart?: string
    headEnd?: string
    bodyStart?: string
    bodyEnd?: string
  }
  accessibility?: {
    addBypassLinks?: boolean
  }
}

function sanitizeHtmlValue(value: string | undefined, fallback = ''): string {
  return value?.replace(/[^a-zA-Z0-9_-]/g, '') || fallback
}
function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function replaceHtmlCommentSlot(html: string, slotName: string, content: string): string {
  return html.replace(`<!-- ${slotName} -->`, content)
}

/** Applies /.figma/make/site.json to the generated document shell. */
function figmaSiteConfiguration(config: FigmaSiteConfiguration): Plugin {
  const { language, slots, tags, robotsTxt } = configuredSite(config)
  return {
    name: 'figma-site-configuration',
    configureServer(server) {
      if (!robotsTxt) return
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== '/robots.txt') return next()
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.end(robotsTxt)
      })
    },
    generateBundle() {
      if (robotsTxt) this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robotsTxt })
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const result = Object.entries({ lang: language, ...slots }).reduce(
          (document, [slot, value]) => replaceHtmlCommentSlot(document, 'figma:' + slot, value),
          html,
        )
        return { html: result, tags }
      },
    },
  }
}

function configuredSite(config: FigmaSiteConfiguration) {
  const title = config.title ?? 'Figma Make App'
  const slots = siteInsertionSlots(title, config.customScripts)
  const noIndex = config.robots?.index === false
  return {
    language: sanitizeHtmlValue(config.language, 'en'),
    slots,
    robotsTxt: noIndex ? 'User-agent: *\nDisallow: /\n' : '',
    tags: [
      ...siteMetadata(config, title, noIndex),
      ...optionalSiteTags(config),
    ],
  }
}

function optionalSiteTags(config: FigmaSiteConfiguration) {
  return [
    ...analyticsTags(sanitizeHtmlValue(config.analytics?.googleAnalyticsId)),
    ...bypassLinkTags(config.accessibility?.addBypassLinks),
  ]
}

function siteInsertionSlots(title: string, scripts: FigmaSiteConfiguration['customScripts']) {
  const names = {
    'head-start': 'headStart',
    'head-end': 'headEnd',
    'body-start': 'bodyStart',
    'body-end': 'bodyEnd',
  } as const
  return {
    title: escapeHtmlText(title),
    ...Object.fromEntries(Object.entries(names).map(([slot, field]) => [slot, scripts?.[field] ?? ''])),
  }
}

function faviconTags(icons: FigmaSiteConfiguration['icons']): HtmlTagDescriptor[] {
  const href = icons?.icon ?? '/favicon.png'
  return href ? [{ tag: 'link', attrs: { rel: 'icon', href }, injectTo: 'head' }] : []
}

function siteMetadata(config: FigmaSiteConfiguration, title: string, noIndex: boolean): HtmlTagDescriptor[] {
  const description = config.description
  const image = config.openGraph?.image
  const primary = [
    { name: 'description', content: description },
    { name: 'robots', content: noIndex ? 'noindex, nofollow' : undefined },
  ]
  const social = [
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    { property: 'og:image', content: image },
    { name: 'twitter:card', content: image && 'summary_large_image' },
    { name: 'twitter:image', content: image },
  ]
  return [...metaTags(primary), ...faviconTags(config.icons), ...metaTags(social)]
}

function metaTags(entries: { name?: string; property?: string; content?: string }[]): HtmlTagDescriptor[] {
  return entries.flatMap(({ content, ...attrs }) =>
    content ? [{ tag: 'meta', attrs: { ...attrs, content }, injectTo: 'head' }] : [],
  )
}

function analyticsTags(googleAnalyticsId: string): HtmlTagDescriptor[] {
  if (!googleAnalyticsId) return []
  return [
    {
      tag: 'script',
      attrs: {
        async: true,
        src: `https://www.googletagmanager.com/gtag/js?id=${googleAnalyticsId}`,
      },
      injectTo: 'head',
    },
    {
      tag: 'script',
      children: `
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', ${JSON.stringify(googleAnalyticsId)});
`,
      injectTo: 'head',
    },
  ]
}

function bypassLinkTags(enabled?: boolean): HtmlTagDescriptor[] {
  if (!enabled) return []
  return [
    {
      tag: 'style',
      children: `
  .figma-bypass-link {
    position: fixed;
    top: 8px;
    left: 8px;
    z-index: 2147483647;
    transform: translateY(-150%);
    border-radius: 6px;
    background: #111827;
    color: #fff;
    padding: 8px 12px;
    font: 600 14px/1.2 system-ui, sans-serif;
    text-decoration: none;
  }
  .figma-bypass-link:focus {
    transform: translateY(0);
  }
`,
      injectTo: 'head',
    },
    {
      tag: 'a',
      attrs: { class: 'figma-bypass-link', href: '#root' },
      children: 'Skip to content',
      injectTo: 'body-prepend',
    },
  ]
}

function overlayMessageType(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  return (payload as { type?: string }).type
}

/**
 * Replay the most recent build error to clients that connect after
 * it was first broadcast. Vite buffers an error payload only while
 * no clients are connected and clears the buffer on the first
 * reconnect (see `bufferedMessage` in `createWebSocketServer`), so
 * if the preview iframe reloads after Vite already delivered an
 * error to a live socket, the new socket misses the payload and
 * the overlay stays hidden even though the build is still broken.
 * We intercept `ws.send` to remember the latest error and replay
 * it on every new connection; the cache clears on a successful
 * `update` or `full-reload` so a stale overlay can't survive a
 * fixed build.
 */
function figmaErrorOverlayReplay(): Plugin {
  return {
    name: 'figma-error-overlay-replay',
    apply: 'serve',
    configureServer(server) {
      let lastError: object | null = null

      const origSend = server.ws.send.bind(server.ws) as (...args: any[]) => void
      server.ws.send = ((...args: any[]) => {
        const payload = args[0]
        const type = overlayMessageType(payload)
        if (type === 'error') lastError = payload
        if (type === 'update' || type === 'full-reload') lastError = null
        return origSend(...args)
      }) as typeof server.ws.send

      server.ws.on('connection', (socket) => {
        if (lastError !== null) {
          socket.send(JSON.stringify(lastError))
        }
      })
    },
  }
}

/**
 * Reload when a module that previously defined a React Refresh boundary stops
 * defining one. This happens when an agent moves a component into a new file
 * and replaces the old module with a re-export:
 *
 *   export { default } from './app/App'
 *
 * Vite otherwise accepts the update using the previous module's HMR boundary,
 * but the re-export-only transform no longer registers a replacement for the
 * mounted component family. React reports a successful refresh while leaving
 * the old tree mounted until the page is reloaded.
 */
function figmaReactRefreshBoundaryFallback(): Plugin {
  type ModuleNode = import('vite').ModuleNode
  const hadRefreshBoundary = new Map<string, boolean>()
  const lostRefreshBoundaries = new Set<string>()
  let sendFullReload: (() => void) | null = null
  const reloadPreview = () => sendFullReload?.()

  function isRefreshModule(id: string) {
    return /\.[jt]sx?(?:\?|$)/.test(id) && !id.includes('/node_modules/')
  }

  function hasLostBoundary(id: string | null) {
    return id !== null && lostRefreshBoundaries.has(id.split('?')[0])
  }

  function findLostBoundary(modules: ModuleNode[]) {
    const visited = new Set<ModuleNode>()
    const pending = [...modules]
    for (let current = pending.pop(); current; current = pending.pop()) {
      if (visited.has(current)) continue
      visited.add(current)
      if (hasLostBoundary(current.id)) return true
      pending.push(...current.importers)
    }
    return false
  }

  return {
    name: 'figma-react-refresh-boundary-fallback',
    apply: 'serve',
    enforce: 'post',
    configureServer(server) {
      sendFullReload = () => server.ws.send({ type: 'full-reload', path: '*' })
    },
    handleHotUpdate({ modules, server, timestamp }) {
      if (lostRefreshBoundaries.size === 0) return

      if (!findLostBoundary(modules)) return

      const invalidated = new Set<ModuleNode>()
      for (const module of modules) {
        server.moduleGraph.invalidateModule(module, invalidated, timestamp, true)
      }
      reloadPreview()
      return []
    },
    transform(code, id) {
      if (!isRefreshModule(id)) return null

      const [moduleId] = id.split('?')
      const hasRefreshBoundary = code.includes('registerExportsForReactRefresh')
      const previousHadRefreshBoundary = hadRefreshBoundary.get(moduleId)
      hadRefreshBoundary.set(moduleId, hasRefreshBoundary)

      if (hasRefreshBoundary) {
        lostRefreshBoundaries.delete(moduleId)
      } else if (previousHadRefreshBoundary) {
        lostRefreshBoundaries.add(moduleId)
        queueMicrotask(reloadPreview)
      }

      return null
    },
  }
}

/**
 * Serves a blank render-target page at /.figma/make/kit.html that
 * the Figma preview script drives directly. The page exposes a
 * registry of every file matching `storiesGlob` on
 * window.__FIGMA__.stories so the design surface can dynamically
 * import + mount each entry into its own grid view.
 *
 * Dev-only: `apply: 'serve'` gates the plugin to `vite dev`. Prod
 * builds (`vite build`) skip it entirely so the route doesn't leak
 * into shipped bundles.
 */
function figmaMakeKitPlugin(options: { storiesGlob: string | string[] }): Plugin {
  const storiesGlob = Array.isArray(options.storiesGlob) ? options.storiesGlob : [options.storiesGlob]
  const ROUTE = '/.figma/make/kit.html'
  const VIRTUAL_ID = 'virtual:figma-stories'
  const RESOLVED_ID = '\0' + VIRTUAL_ID
  const STORIES_MODULE = `export const stories = import.meta.glob(${JSON.stringify(storiesGlob)})`
  const HTML_BOOTSTRAP = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body>
<div id="figma-make-kit-root"></div>
<script type="module">
  import { stories } from 'virtual:figma-stories'
  window.__FIGMA__ = Object.assign(window.__FIGMA__ ?? {}, { stories })
  window.dispatchEvent(new CustomEvent('figma.ready'))
</script>
</body>
</html>`

  return {
    name: 'figma-make-kit',
    apply: 'serve',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID
      return null
    },
    load(id) {
      if (id !== RESOLVED_ID) return null
      return STORIES_MODULE
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || ''
        if (url.split('?')[0] !== ROUTE) return next()

        try {
          res.setHeader('Content-Type', 'text/html')
          res.end(await server.transformIndexHtml(url, HTML_BOOTSTRAP))
        } catch (err) {
          next(err as Error)
        }
      })
    },
  }
}

/**
 * Reports the sources of dependencies linked from outside node_modules (pnpm
 * or npm workspaces, `file:`, `link:`) under `node_modules/<name>/`, the way
 * installed packages appear in sourcemaps. Vite otherwise reports their real
 * path, such as `libraries/<name>/`.
 */
function figmaLinkedPackageSourcemaps(): Plugin {
  const packageJson = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8'))
  const linkedPackages = Object.keys({ ...packageJson.dependencies, ...packageJson.devDependencies }).flatMap((name) => {
    const installedDir = path.resolve(import.meta.dirname, 'node_modules', name)
    try {
      const realDir = fs.realpathSync(installedDir)
      return realDir.split(path.sep).includes('node_modules') ? [] : [{ installedDir, realDir }]
    } catch {
      return []
    }
  })
  const sourceMappingUrl = /\/\/# sourceMappingURL=(\S+)\s*$/

  function installedPath(file: string) {
    const linked = linkedPackages.find(({ realDir }) => file.startsWith(realDir + path.sep))
    return linked && path.join(linked.installedDir, path.relative(linked.realDir, file))
  }
  function loadSourceMap(file: string, url: string) {
    if (url.startsWith('data:')) {
      return { map: JSON.parse(Buffer.from(url.split(',')[1], 'base64').toString()), mapDir: path.dirname(file) }
    }
    const mapFile = path.resolve(path.dirname(file), url)
    return { map: JSON.parse(fs.readFileSync(mapFile, 'utf8')), mapDir: path.dirname(mapFile) }
  }

  function readSourceMap(file: string, code: string) {
    const url = sourceMappingUrl.exec(code)?.[1]
    try {
      if (url) return loadSourceMap(file, url)
    } catch {}
    // Without a usable input map, map every line to itself.
    const mappings = code.split('\n').map((_, i) => (i ? 'AACA' : 'AAAA'))
    const map = { version: 3, sources: [file], sourcesContent: [code], names: [], mappings: mappings.join(';') }
    return { map, mapDir: path.dirname(file) }
  }

  return {
    name: 'figma-linked-package-sourcemaps',
    enforce: 'pre',
    load(id) {
      // Leave queried imports such as ?raw and ?url to Vite's own loaders.
      if (!/^[^?]+\.[cm]?[jt]sx?$/.test(id) || !installedPath(id)) return null

      const code = fs.readFileSync(id, 'utf8')
      const { map, mapDir } = readSourceMap(id, code)
      const sourceRoot = path.resolve(mapDir, map.sourceRoot ?? '')
      map.sources = map.sources.map((source: string) => {
        const original = path.resolve(sourceRoot, source)
        return installedPath(original) ?? original
      })
      delete map.sourceRoot
      return { code: code.replace(sourceMappingUrl, ''), map }
    },
  }
}
