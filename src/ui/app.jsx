// Explain Lens's two views, built with Astryx components on the black "lens" theme (themes/lens).
//   The box (default): the explanation only (and, for math, a ManimGL clip). Three buttons: explain in
//     detail, minimize (to a small "0" at the same spot) and close. It sizes itself to its content, always
//     wider than tall: the page measures it, main.js resizes the window (place.js fitBox).
//   The detail window (?view=detail): a big landscape window with the full explanation on the left and,
//     on the right, the clip, the code it found, related ideas and web pages to read more.
import '@astryxdesign/core/reset.css'
import '@astryxdesign/core/astryx.css'
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Theme } from '@astryxdesign/core/theme'
import { VStack } from '@astryxdesign/core/VStack'
import { HStack } from '@astryxdesign/core/HStack'
import { Text } from '@astryxdesign/core/Text'
import { Link } from '@astryxdesign/core/Link'
import { Button } from '@astryxdesign/core/Button'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Icon } from '@astryxdesign/core/Icon'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Markdown } from '@astryxdesign/core/Markdown'
import { Code } from '@astryxdesign/core/Code'
import { CodeBlock } from '@astryxdesign/core/CodeBlock'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Divider } from '@astryxdesign/core/Divider'
import { TextInput } from '@astryxdesign/core/TextInput'
import { themes, defaultThemeSlug, themeModes } from '../astryx-themes'
import { fresh, reduce, freshDetail, reduceDetail, codeRef, settleMarkdown } from './state.js'
// Math in the explanation ($L^2 d$, $$…$$) is typeset with KaTeX. Before, the box showed the raw dollar signs
// (2026-11-24 screenshot). KaTeX's own stylesheet and fonts are its typesetting, not app styling.
import katex from 'katex'
import 'katex/dist/katex.min.css'

// Astryx has no math component, and KaTeX hands back HTML, so this is the one raw element in the app.
// trust: false keeps \href, \url and \htmlClass out; a formula KaTeX can't read is shown as code instead.
function MathTex({ value, display }) {
  let html = null
  try { html = katex.renderToString(String(value), { displayMode: display === 'block', throwOnError: true, trust: false, strict: 'ignore', output: 'htmlAndMathml' }) } catch { /* shown as code below */ }
  if (html == null) return <Code>{value}</Code>
  return <span dangerouslySetInnerHTML={{ __html: html }} />
}

const lens = window.lens

// the window is frameless: the top row and the dot drag it, buttons don't
const drag = { WebkitAppRegion: 'drag' }
const noDrag = { WebkitAppRegion: 'no-drag' }

function Answer({ st, text = st.answer, busy = st.busy }) {
  const components = {
    inlineCode: ({ children }) => {
      const ref = codeRef(children, st.snippets)
      if (!ref) return <Code>{children}</Code>
      return <Link onClick={(e) => { e.preventDefault(); lens.openCode(ref.file, ref.line) }} tooltip="Open in VS Code"><Code color="inherit">{children}</Code></Link>
    },
    math: ({ value, display }) => <MathTex value={value} display={display} />,
  }
  return (
    <Markdown isStreaming={busy} components={components} contentWidth="100%"
      onLinkClick={(href, e) => { e.preventDefault(); lens.openUrl(href); return false }}>
      {busy ? settleMarkdown(text) : text}
    </Markdown>
  )
}

// "I didn't understand": a follow-up question under the explanation. Enter sends it; an empty Enter asks for the
// same thing again, simpler. The answers stream in as questions and answers under the explanation.
function FollowUp({ st, view, disabled }) {
  const first = view === 'box' && st.ready
  const [q, setQ] = useState('')
  const send = () => { if (disabled || st.asking || (first && !q.trim())) return; lens.ask(q, view); setQ('') }
  return (
    <HStack gap={1} vAlign="center" paddingInline={3} paddingBlock={1}>
      <TextInput size="sm" label="Ask a follow-up" isLabelHidden width="100%" value={q} onChange={setQ} onEnter={send}
        placeholder={first ? 'Ask anything. It uses the project you are in.' : "Didn't get it? Ask here (Enter alone = explain simpler)"} hasAutoFocus={first} isDisabled={disabled || st.asking} />
      <IconButton size="sm" variant="ghost" label="Ask" icon={<Icon icon="chevronRight" />} isDisabled={disabled || st.asking} onClick={send} />
    </HStack>
  )
}

function Followups({ st }) {
  return st.qa.map((x, i) => (
    <VStack key={i} gap={1}>
      <Text type="supporting" weight="semibold">{x.q || 'Explain it simpler'}</Text>
      {x.a ? <Answer st={st} text={x.a} busy={st.asking && i === st.qa.length - 1} /> : <Spinner size="sm" />}
    </VStack>
  ))
}

function Box() {
  const [st, dispatch] = useReducer(reduce, undefined, () => fresh())
  const [mode, setMode] = useState('full')
  const top = useRef(null)
  const content = useRef(null)
  const busy = useRef(false)
  const remeasure = useRef(() => {})
  const bottom = useRef(null)
  busy.current = st.busy || st.asking
  useEffect(() => { if (!st.busy && !st.asking) remeasure.current() }, [st.busy, st.asking])

  useEffect(() => { lens.onState(dispatch); lens.onMode(setMode) }, [])
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') lens.close() }
    // any plain web link opens in Chrome, never inside the box
    const onClick = (e) => {
      const a = e.target.closest && e.target.closest('a[href^="http"]')
      if (a) { e.preventDefault(); lens.openUrl(a.href) }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('click', onClick, true)
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('click', onClick, true) }
  }, [])

  // tell main.js how tall the box should be: the top row plus the content's natural height
  useLayoutEffect(() => {
    if (mode !== 'full' || !content.current) return
    // send the width it was measured at: main.js drops reports from before its last resize
    // and only once the size has been still for a moment: a passing tall frame (a code block before its
    // highlighting, a clip before it loads) would otherwise widen the box for good
    // While the answer is being written the box keeps the size it opened at (main.js show(), BOX.work):
    // fitting on every streamed chunk made it grow step by step. It fits once the answer is done.
    let timer = 0
    const measure = () => {
      if (busy.current) return
      lens.fit((top.current ? top.current.offsetHeight : 0) + content.current.offsetHeight + (bottom.current ? bottom.current.offsetHeight : 0), window.innerWidth)
    }
    const report = () => { clearTimeout(timer); timer = setTimeout(measure, 120) }
    remeasure.current = report
    measure()
    const ro = new ResizeObserver(report)
    ro.observe(content.current)
    return () => { clearTimeout(timer); ro.disconnect() }
  }, [mode])

  if (mode === 'min') {
    return (
      <HStack height="100vh" hAlign="center" vAlign="center" style={drag}>
        <HStack style={noDrag}>
          <Button size="sm" variant="ghost" label="0" tooltip="Show the explanation" onClick={() => lens.restore()} />
        </HStack>
      </HStack>
    )
  }

  return (
    <VStack height="100vh" gap={0}>
      <HStack ref={top} gap={0.5} paddingInline={1} paddingBlockStart={1} hAlign="end" style={drag}>
        <HStack gap={0.5} style={noDrag}>
          <IconButton size="sm" variant="ghost" label="Explain in detail" icon={<Icon icon="externalLink" />}
            isDisabled={!st.answer || st.busy} onClick={() => lens.openDetail()} />
          <IconButton size="sm" variant="ghost" label="Minimize" icon={<Icon icon="chevronDown" />} onClick={() => lens.minimize()} />
          <IconButton size="sm" variant="ghost" label="Close (Esc)" icon={<Icon icon="close" />} onClick={() => lens.close()} />
        </HStack>
      </HStack>
      <VStack isScrollable style={{ flex: 1, minHeight: 0 }}>
        <VStack ref={content} gap={2} paddingInline={3} paddingBlockEnd={3}>
          {(st.status || (st.busy && !st.answer)) && (
            <HStack gap={1} vAlign="center">
              {st.busy && !st.answer && <Spinner size="sm" />}
              <Text type="supporting" color="secondary">{st.status}</Text>
            </HStack>
          )}
          {st.answer && <Answer st={st} />}
          {st.drawing && <Spinner size="sm" />}
          <Followups st={st} />
          {/* fixed width: a 16:9 clip that grew with the box would make widening useless (see fitBox) */}
          {st.video && <video src={st.video} autoPlay loop muted playsInline style={{ width: '24rem', maxWidth: '100%', display: 'block' }} />}
        </VStack>
      </VStack>
      <VStack ref={bottom} gap={0}><FollowUp st={st} view="box" disabled={!(st.ready || (st.answer && !st.busy))} /></VStack>
    </VStack>
  )
}

const languageOf = (file) => ({ py: 'python', js: 'javascript', mjs: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx', json: 'json',
  md: 'markdown', sh: 'bash', yml: 'yaml', yaml: 'yaml', rs: 'rust', go: 'go', java: 'java', sql: 'sql', css: 'css', html: 'html' })[
  (/\.([a-z0-9]+)$/i.exec(file || '') || [])[1]?.toLowerCase()] || 'plaintext'

function Side({ title, children }) {
  return (
    <VStack gap={1}>
      <Text type="label" color="secondary">{title}</Text>
      {children}
    </VStack>
  )
}

function Detail() {
  const [st, dispatch] = useReducer(reduceDetail, undefined, () => freshDetail())
  useEffect(() => { lens.onDetail(dispatch) }, [])
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') lens.closeDetail() }
    const onClick = (e) => {
      const a = e.target.closest && e.target.closest('a[href^="http"]')
      if (a) { e.preventDefault(); lens.openUrl(a.href) }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('click', onClick, true)
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('click', onClick, true) }
  }, [])
  const hasSide = st.video || st.snippets.length > 0 || st.related.length > 0 || st.web.length > 0
  return (
    <VStack height="100vh" gap={0}>
      <HStack gap={1} padding={2} vAlign="center" style={drag}>
        <HStack style={{ flex: 1, minWidth: 0 }}>
          <Text weight="semibold" size="lg" maxLines={1}>{st.title || 'Explain Lens'}</Text>
        </HStack>
        <HStack style={noDrag}>
          <IconButton size="sm" variant="ghost" label="Close (Esc)" icon={<Icon icon="close" />} onClick={() => lens.closeDetail()} />
        </HStack>
      </HStack>
      <Divider />
      <HStack gap={0} style={{ flex: 1, minHeight: 0 }}>
        <VStack isScrollable gap={2} padding={4} style={{ flex: 1, minWidth: 0 }}>
          {st.busy && !st.text && (
            <HStack gap={1} vAlign="center"><Spinner size="sm" /><Text type="supporting" color="secondary">Writing the detailed explanation…</Text></HStack>
          )}
          {st.error && <Text type="supporting" weight="semibold">{st.error}</Text>}
          {st.text && <Answer st={st} text={st.text} busy={st.busy} />}
          <Followups st={st} />
        </VStack>
        {hasSide && <Divider orientation="vertical" />}
        {hasSide && (
          <VStack isScrollable gap={3} padding={3} width="22rem">
            {st.video && <video src={st.video} autoPlay loop muted playsInline style={{ width: '100%', display: 'block' }} />}
            {st.snippets.length > 0 && (
              <Side title="In your code">
                {st.snippets.map((sn) => (
                  <Collapsible key={`${sn.file}:${sn.line}`} defaultIsOpen={false} chevronPosition="start" trigger={<Code>{`${sn.file}:${sn.line}`}</Code>}>
                    <VStack gap={1} hAlign="start">
                      {sn.code && <CodeBlock code={sn.code} language={languageOf(sn.file)} size="sm" width="100%" hasLineNumbers
                        startLineNumber={sn.from || 1} highlightLines={[sn.line]} hasLanguageLabel={false} maxHeight="14rem" />}
                      <Button size="sm" variant="ghost" label="Open in VS Code" onClick={() => lens.openCode(sn.file, sn.line)} />
                    </VStack>
                  </Collapsible>
                ))}
              </Side>
            )}
            {st.related.length > 0 && (
              <Side title="Related ideas">
                {st.related.map((r) => <Text key={r} type="supporting">{r}</Text>)}
              </Side>
            )}
            {st.web.length > 0 && (
              <Side title="Read more">
                {st.web.map((w) => (
                  <VStack key={w.url} gap={0}>
                    <Link onClick={(e) => { e.preventDefault(); lens.openUrl(w.url) }} maxLines={2}>{w.title}</Link>
                    <Text type="supporting" size="2xs" color="secondary">{w.site}</Text>
                  </VStack>
                ))}
              </Side>
            )}
          </VStack>
        )}
      </HStack>
      <Divider />
      <FollowUp st={st} view="detail" disabled={!st.text || st.busy} />
    </VStack>
  )
}

const view = new URLSearchParams(window.location.search).get('view')

createRoot(document.getElementById('root')).render(
  <Theme theme={themes[defaultThemeSlug]} mode={themeModes[defaultThemeSlug] ?? 'dark'}>
    {view === 'detail' ? <Detail /> : <Box />}
  </Theme>,
)
