const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const { createRequire } = require('node:module')
const root = process.argv[2]
const frontendRequire = createRequire(path.join(root, 'frontend/package.json'))
const ts = frontendRequire('typescript')
const React = frontendRequire('react')
const { renderToStaticMarkup } = frontendRequire('react-dom/server')
function load(relative, imports = {}) {
  const filename = path.join(root, relative)
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(compiled, { module, exports: module.exports,
    require: name => Object.hasOwn(imports, name) ? imports[name] : frontendRequire(name),
  }, { filename })
  return module.exports
}
const diagnostics = load('frontend/src/components/RecordingDiagnostics.tsx')
const { RecordingDiagnostics } = diagnostics
function text(status) {
  return renderToStaticMarkup(React.createElement(RecordingDiagnostics, { status }))
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '')
}
const completed = {
  recording_id: 'one', status: 'completed', elapsed_s: 99, frame_count: 9900,
  capture_elapsed_s: 10, processing_elapsed_s: 2,
  diagnostics: { camera_fps: 59.2, writer_fps: 58.9, actual_fps: 60,
    delivered_frames: 592, written_frames: 589, io_queue_depth: 0, queue_capacity: 8,
    dropped_frames: null, frame_number_gaps: null, actual_format: 'raw', warnings: [],
    write_ms_avg: 0, stream_statistics: { transmission_errors: 0, underruns: null, ignored: 0 },
  },
}
let rendered = text(completed)
assert.ok(rendered.includes('FPS камеры59.2'))
assert.ok(rendered.includes('FPS записи58.9'))
assert.ok(rendered.includes('Получено кадров592'))
assert.ok(rendered.includes('Записано кадров589'))
assert.ok(rendered.includes('Очередь0 / 8'))
assert.ok(rendered.includes('Пропуски, не менее—'))
assert.ok(rendered.includes('Время съёмки10.0 с'))
assert.ok(rendered.includes('Завершение и обработка2.0 с'))
assert.ok(rendered.includes('Формат: RAW без сжатия'))
assert.ok(rendered.includes('Запись кадра, среднее0.00 мс'))
assert.ok(!rendered.includes('9900') && !rendered.includes('99.0'))
assert.ok(!rendered.includes('Пропущено') && !rendered.includes('Ошибки передачи:'))
for (const unavailable of [null, undefined, NaN, Infinity]) {
  assert.ok(text({ ...completed, diagnostics: { camera_fps: unavailable } }).includes('FPS камеры—'))
}
assert.ok(text({ ...completed, diagnostics: { camera_fps: 0 } }).includes('FPS камеры0.0'))
rendered = text({ ...completed, diagnostics: { ...completed.diagnostics,
  dropped_frames: 3, warnings: ['Диск заполнен'], stream_statistics: { transmission_errors: 2, underruns: 0 },
} })
assert.ok(rendered.includes('Пропущено не менее 3 кадров.'))
assert.ok(rendered.includes('Ошибки передачи: 2.'))
assert.ok(rendered.includes('Диск заполнен'))
assert.ok(!rendered.includes('Нехватка буферов:'))
rendered = text({ recording_id: 'legacy', status: 'completed', elapsed_s: 2, frame_count: 120 })
assert.ok(rendered.includes('FPS камеры—') && rendered.includes('FPS записи—'))
assert.ok(rendered.includes('Кадров (старый статус)120'))

const states = []
let cursor = 0, effects = [], mutations = [], poll, cameraConnected = true
const calls = []
const queryClient = {
  cancelQueries: async options => calls.push(['cancel', options.queryKey]),
  invalidateQueries: options => calls.push(['invalidate', options.queryKey]),
}
const react = { ...React,
  useState: initial => {
    const index = cursor++
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
    return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
  },
  useMemo: callback => callback(), useEffect: callback => effects.push(callback),
}
const api = {
  startRecording: async config => { calls.push(['start', config]); return { recording_id: 'one', status: 'recording' } },
  stopRecording: async () => completed,
}
const queries = {
  useQueryClient: () => queryClient,
  useQuery: options => ({ data: options.queryKey[0] === 'camera-status' ? { connected: cameraConnected }
    : options.queryKey[0] === 'calibration' ? { profiles: [{ name: 'default' }] }
    : poll }),
  useMutation: options => { mutations.push(options); return { isPending: false, mutate: () => {} } },
}
const mui = new Proxy({}, { get: (_target, key) => String(key) })
const { CapturePage } = load('frontend/src/pages/CapturePage.tsx', {
  react, '@mui/material': mui, '@tanstack/react-query': queries,
  '../constants/capture': load('frontend/src/constants/capture.ts'),
  '../hooks/useDebouncedValue': { useDebouncedValue: value => value },
  '../hooks/useCalibrationProfile': { useCalibrationProfile: () => ({ profile: 'default', setProfile: () => {} }), calibrationDirectionCaption: () => '' },
  '../hooks/useSpectralRows': { useSpectralRows: () => ({ rows: { start: 1, end: 2 }, valid: true, setRows: () => {} }), validSpectralRows: () => true },
  '../hooks/usePreviewStream': { usePreviewStream: () => ({ imgRef: {}, error: null, statistics: null }) },
  '../components/PreviewRange': { PreviewRange: () => null },
  '../components/RecordingDiagnostics': diagnostics,
  '../api/client': { api },
})
function render() { cursor = 0; effects = []; mutations = []; return CapturePage() }
function elements(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(child => elements(child, predicate))
  if (!tree || typeof tree !== 'object' || !tree.props) return []
  return [...(predicate(tree) ? [tree] : []), ...elements(tree.props.children, predicate)]
}
function select(tree, label) { return elements(tree, item => item.type === 'Select' && item.props.label === label)[0] }
;(async () => {
  let tree = render()
  assert.equal(select(tree, 'Формат записи').props.value, 'raw')
  assert.equal(select(tree, 'Формат записи').props.disabled, false)
  await mutations[0].mutationFn()
  assert.equal(calls.at(-1)[1].recording_format, 'raw')
  assert.equal(calls.at(-1)[1].pixel_format, 'mono8')
  select(tree, 'Формат записи').props.onChange({ target: { value: 'avi' } })
  select(tree, 'Глубина цвета').props.onChange({ target: { value: 'mono16' } })
  tree = render()
  await mutations[0].mutationFn()
  assert.equal(calls.at(-1)[1].recording_format, 'avi')
  assert.equal(calls.at(-1)[1].pixel_format, 'mono16')
  mutations[0].onSuccess({ recording_id: 'one', status: 'recording', elapsed_s: 1, frame_count: 60 })
  tree = render()
  assert.equal(select(tree, 'Формат записи').props.disabled, true)
  assert.equal(select(tree, 'Глубина цвета').props.disabled, true)
  await mutations[1].onSuccess(completed)
  assert.ok(calls.some(([action, key]) => action === 'cancel' && key.join('/') === 'recording/one'))
  for (const key of ['recordings', 'recording-files']) {
    assert.ok(calls.some(([action, query]) => action === 'invalidate' && query[0] === key))
  }
  // This cached poll predates Stop and must not replace the completed snapshot.
  poll = { recording_id: 'one', status: 'recording', elapsed_s: 1, frame_count: 60 }
  render(); effects.forEach(effect => effect())
  tree = render()
  assert.equal(elements(tree, item => item.type === RecordingDiagnostics)[0].props.status, completed)
  assert.equal(select(tree, 'Формат записи').props.disabled, false)
  // Auto-completion has the same catalog invalidation contract as manual Stop.
  poll = undefined
  mutations[0].onSuccess({ recording_id: 'two', status: 'recording', elapsed_s: 0, frame_count: 0 })
  poll = completed // A previous recording's late result has no ownership of this one.
  calls.length = 0
  render(); effects.forEach(effect => effect())
  tree = render()
  assert.equal(elements(tree, item => item.type === RecordingDiagnostics)[0].props.status.status, 'recording')
  assert.equal(calls.length, 0)
  poll = { ...completed, recording_id: 'two', status: 'processing' }
  render(); effects.forEach(effect => effect())
  poll = { ...completed, recording_id: 'two', status: 'recording' }
  render(); effects.forEach(effect => effect())
  tree = render()
  assert.equal(elements(tree, item => item.type === RecordingDiagnostics)[0].props.status.status, 'processing')
  poll = { ...completed, recording_id: 'two' }
  calls.length = 0
  render(); effects.forEach(effect => effect())
  tree = render()
  assert.equal(elements(tree, item => item.type === RecordingDiagnostics)[0].props.status.recording_id, 'two')
  assert.equal(elements(tree, item => item.type === RecordingDiagnostics)[0].props.status.status, 'completed')
  assert.deepEqual(calls.map(([, key]) => [...key]), [['recordings'], ['recording-files']])
  cameraConnected = false
  tree = render()
  assert.equal(tree.type, 'Alert')
  assert.ok(tree.props.children.includes('Сначала подключите камеру'))
  console.log('recording diagnostics rendering, format payload, frozen status, and catalog checks passed')
})().catch(error => { console.error(error); process.exitCode = 1 })
