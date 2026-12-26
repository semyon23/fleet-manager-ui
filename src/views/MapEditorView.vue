<script setup>
import PrecisionPanel from '../components/editor/PrecisionPanel.vue'
import EditPreview from '../components/editor/EditPreview.vue'
import RoadDimension from '../components/editor/RoadDimension.vue'
import { editLabels, usePrecisionEdits } from '../composables/usePrecisionEdits'
import { exactTarget, roadSnap } from '../lib/editor/precision'
import { junctionNetwork } from '../lib/editor/junction'
import RoutePanel from '../components/editor/RoutePanel.vue'
import RouteOverlay from '../components/editor/RouteOverlay.vue'
import JunctionPanel from '../components/editor/JunctionPanel.vue'
import CurvePanel from '../components/editor/CurvePanel.vue'
import RoadPreview from '../components/editor/RoadPreview.vue'
import { useRoadTools } from '../composables/useRoadTools'
import { useRouteCheck } from '../composables/useRouteCheck'
import SaveReview from '../components/maps/SaveReview.vue'
import MapCopyDialog from '../components/maps/MapCopyDialog.vue'
import { downloadMap } from '../lib/mapFiles'
import PropertyInput from '../components/editor/PropertyInput.vue'
import ToolRail from '../components/editor/ToolRail.vue'
import NetworkCheck from '../components/editor/NetworkCheck.vue'
import { useEditorCamera } from '../composables/useEditorCamera'
import { sectionIds, changeDirection, splitRoad, mergeRoad, renameNode } from '../lib/editor/network'
import { copyPoints, pastePoints, transformPoints, pointArray } from '../lib/editor/selection'
import { sampledTurn, resizeTurn } from '../lib/editor/turn'
import { issueCounts } from '../lib/editor/changes'
import { inspectMap } from '../lib/editor/checks'
import { computed, ref, watch, onMounted, onBeforeUnmount, reactive, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useMapsStore } from '../stores/maps'
import { pixelToWorld, worldToPixel } from '../lib/nav2meta'
import { exportNav2GeoJson, downloadJson } from '../lib/exportGeoJson'
import { exportLif } from '../lib/exportLif'
import { exportLifMulti } from '../lib/exportLifMulti'
import { parseLif } from '../lib/importLif'
import { validateMap } from '../lib/validateMap'
import { graphConfigs } from '../lib/graphConfig'
import * as api from '../api'
import StationSymbol from '../components/StationSymbol.vue'
import StationGeometry from '../components/StationGeometry.vue'
import StationPanel from '../components/editor/StationPanel.vue'
import { stationTypes, stationMeta, stationSpec, stationLabels } from '../lib/stations'
import { approachHeading } from '../lib/editor/stations'
import { useStationEditor } from '../composables/useStationEditor'
import { useSequentialIds } from '../composables/useSequentialIds'
import { useAxisTicks } from '../composables/useAxisTicks'
import ActionListEditor from '../components/editor/ActionListEditor.vue'
import ZonePanel from '../components/editor/ZonePanel.vue'
import EdgePanel from '../components/editor/EdgePanel.vue'
import { ZONE_TYPES, zoneTypeMeta, zoneDefaults } from '../lib/vda5050'
import { buildZoneSet, edgeLengthMeters, nodeLookup } from '../lib/vdaLayout'
import { isPlainPoint, reserveEdgeId, crossing, connectRoadCrossings, cornerAt, distanceToFirstCrossing, nearestRoadPoint, roundCorner, straightRoadReach } from '../lib/roadEdit'
import {
  pointInPolygon, signedArea, centroid, rectFromCorners, corridorPolygonPx, pointsAttr,
  worldAngleToSvgDeg, radToDeg, degToRad, normalizeAngle,
  unitVector, sampleSegment, arcThrough3, arcTangent, arcEndDirection, sampleArc, arcPoint, arcFixedRadius, filletCorner, clampArcSweep,
  snapDirection, snapToRay,
} from '../lib/geometry'
import { useTheme } from '../composables/useTheme'
import { useRiskyAction } from '../composables/useRiskyAction'
import {
  NButton,
  NInput,
  NInputNumber,
  NSwitch,
  NDropdown,
  NModal,
  NTabs,
  NTabPane,
  NTag,
  useMessage,
} from 'naive-ui'

const route = useRoute()
const router = useRouter()
const store = useMapsStore()
const msg = useMessage()
const risky = useRiskyAction()
const { isDark } = useTheme()

// Только полная карта (store.open): строка из списка карт без графа редактору не годится
const map = computed(() => {
  const m = store.get(route.params.id)
  return m?.full ? m : null
})

const nodes = reactive({})
const edges = reactive({})
const layouts = reactive({ nodes: {} })
const selectedNodes = ref([])
const selectedEdges = ref([])
const graph = ref(null)

// Инструменты (соответствуют toolbar-иконкам сверху)
const tool = ref('select') // 'select' | 'node' | 'edge' | 'station'
const fastCreate = ref(false)
const doubleWay = ref(false)

// Search в левой панели
const search = ref('')

// Visibility toggles
const showGrid = ref(true)
const showLabels = ref(true)
const showAllPoints = ref(false)
// Keep junctions, work points and endpoints readable at warehouse scale.
const intermediate = computed(() => {
  const links = new Map()
  for (const e of map.value?.edges || []) {
    for (const [a,b] of [[e.from,e.to],[e.to,e.from]]) {
      if (!links.has(a)) links.set(a, new Set())
      links.get(a).add(b)
    }
  }
  const ids = new Set()
  for (const w of map.value?.waypoints || []) {
    if (links.get(w.id)?.size === 2 && isPlainPoint(w)) ids.add(w.id)
  }
  for (const s of map.value?.stations || []) for (const id of s.interactionNodeIds) ids.delete(id)
  return ids
})
// Only invalidate renderer styles when crossing a zoom threshold.
const far = computed(() => zoomLevel.value < 3)
const dense = computed(() => (map.value?.edges.length || 0) > 400 && zoomLevel.value < 1.5 && !showAllPoints.value)
const selectedIds = computed(() => new Set(selectedNodes.value))
const simplePoint = n => !showAllPoints.value && far.value &&
  intermediate.value.has(n.pointId) && !selectedIds.value.has(n.pointId)

const showBackground = ref(true)  // SLAM PGM подложка
// showNodes / showEdges убраны — computed-обёртка ломала реактивность
// v-network-graph. При необходимости показ можно сделать через configs.opacity.
const gridInterval = ref(1)
const snapToGrid = ref(false)
// Sequential IDs — вынесено в composables/useSequentialIds
const { sequentialIds, newNodeId, newStationId } = useSequentialIds(map)

// Округляет пиксельные (u, v) координаты к ближайшей вершине сетки.
// Шаг сетки в метрах = gridInterval, конвертируется в пиксели через meta.resolution.
function snapUV(u, v) {
  if (!snapToGrid.value || !map.value?.meta) return { u, v }
  const stepPx = gridInterval.value / map.value.meta.resolution
  if (!stepPx || stepPx < 0.001) return { u, v }
  return {
    u: Math.round(u / stepPx) * stepPx,
    v: Math.round(v / stepPx) * stepPx,
  }
}

// Edge draft (для tool='edge' — держим первую выбранную ноду)
const pendingEdgeStart = ref(null)

// Calibration draft (для tool='calibrate' — держим первую точку)
const pendingCalibrationStart = ref(null)  // { u, v }
// Ссылка на overlay-линию во время калибровки — рисуется в SVG слое поверх графа

// Копипаст: копируем выделенное в JS-переменную (не в system clipboard,
// чтобы работало offline и не требовало permissions). Paste ставит клон
// со сдвигом offset пиксельным и обновляет ID через nextNodeId/nextStationId.
const clipboardItems = ref({ waypoints: [], stations: [], edges: [] })
const PASTE_OFFSET_PX = 20  // ~1м при resolution=0.05

// Preview JSON модалка
const showPreview = ref(false)
// Конфликт версий при сохранении: карту сохранил кто-то другой
const showReview = ref(false)
const showCopy = ref(false)
const draftStatus = computed(() => store.drafts.get(map.value?.id))
const showConflict = ref(false)
const conflictVersion = ref(null)
const previewTab = ref('geojson')
const showHelp = ref(false)  // ? cheatsheet
const SHORTCUTS = [
  { keys: 'P', desc: 'Route Check · pick A and B, then add intermediate stops as needed' },
  { keys: 'J', desc: 'Intersection · pick a center and confirm with Enter' },
  { keys: 'C', desc: 'Smooth road · drag or click two ends, then Enter to apply' },
  { keys: 'I / D', desc: 'Array of points / measure distance' },
  { keys: 'V', desc: 'Roam / Select — pan by drag, click node to select' },
  { keys: 'N', desc: 'Node — single point' },
  { keys: 'B', desc: 'Batch Points — chain of standalone points' },
  { keys: 'L', desc: 'Batch Lines — polyline (point + edge to previous)' },
  { keys: 'W', desc: 'Road — click points; near-right angles snap to 90° and round to R. Shift — 15° steps. Connect crossings joins intersecting roads.' },
  { keys: 'A', desc: 'Arc / turn up to 90° — Radius set: turn of that radius, angle in 15° steps (Shift — any); Radius empty: the click sets the turn' },
  { keys: 'Esc / Enter', desc: 'Finish the road' },
  { keys: 'E', desc: 'Edge — connect two existing nodes' },
  { keys: 'S', desc: 'Station' },
  { keys: 'Z', desc: 'Zone — click corners; click the first corner, double-click or Enter to finish' },
  { keys: 'R', desc: 'Rectangle zone — two opposite corners' },
  { keys: 'Backspace', desc: 'While drawing a zone — remove the last corner' },
  { keys: 'M', desc: 'Box select — rectangle-select nodes' },
  { keys: 'O', desc: 'Set Origin — click sets world (0, 0)' },
  { keys: 'K', desc: 'Calibrate — 2 clicks + meters → recompute m/px' },
  { keys: 'Del', desc: 'Delete selection' },
  { keys: 'Esc', desc: 'Clear selection / cancel draft edge or zone' },
  { keys: 'Ctrl+Z', desc: 'Undo' },
  { keys: 'Ctrl+Y or Ctrl+Shift+Z', desc: 'Redo' },
  { keys: 'Ctrl+C', desc: 'Copy selected nodes' },
  { keys: 'Ctrl+V', desc: 'Paste with offset' },
  { keys: '?', desc: 'This help' },
]
const previewGeoJson = computed(() => {
  if (!map.value) return ''
  try { return JSON.stringify(exportNav2GeoJson(map.value), null, 2) }
  catch (e) { return `// error: ${e.message}` }
})
const previewLif = computed(() => {
  if (!map.value) return ''
  try { return JSON.stringify(exportLif(map.value), null, 2) }
  catch (e) { return `// error: ${e.message}` }
})
const previewZoneSet = computed(() => {
  if (!map.value) return ''
  try { return JSON.stringify(buildZoneSet(map.value), null, 2) }
  catch (e) { return `// error: ${e.message}` }
})
const validation = computed(() => {
  if (!map.value) return { errors: [], warnings: [] }
  return validateMap(map.value)
})

// === Undo/Redo — shallow snapshot ===
// Все мутации в store делаются через spread `[...arr, new]` или `.map(...)` —
// новые массивы, а не изменённые старые. Значит достаточно сохранять
// ссылки на массивы, а не deep-copy каждого элемента. При 500 нодах это
// экономит ~5мс на снапшоте (deep clone был O(n) на каждый push).
// Плюс dedup: если ссылки не изменились — не пушим лишний снапшот.
const history = ref([])
const historyIdx = ref(-1)
const HISTORY_LIMIT = 50

function snapshotFromMap(m) {
  return {
    meta: m.meta,
    waypoints: m.waypoints,
    edges: m.edges,
    stations: m.stations || [],
    zones: m.zones || [],
  }
}
function snapshotsEqual(a, b) {
  return a && b &&
    a.meta === b.meta && a.waypoints === b.waypoints &&
    a.edges === b.edges &&
    a.stations === b.stations &&
    a.zones === b.zones
}
function pushHistory() {
  if (!map.value) return
  const snap = snapshotFromMap(map.value)
  const prev = history.value[historyIdx.value]
  if (snapshotsEqual(prev, snap)) return  // ничего не поменялось
  history.value = history.value.slice(0, historyIdx.value + 1)
  history.value.push(snap)
  historyIdx.value = history.value.length - 1
  if (history.value.length > HISTORY_LIMIT) {
    history.value.shift()
    historyIdx.value--
  }
}
function undo() {
  if (historyIdx.value <= 0) return
  historyIdx.value--
  applySnapshot(history.value[historyIdx.value])
}
function redo() {
  if (historyIdx.value >= history.value.length - 1) return
  historyIdx.value++
  applySnapshot(history.value[historyIdx.value])
}
function applySnapshot(snap) {
  if (!map.value) return
  pathDraft.value = null
  zoneDraft.value = null
  // Передаём ссылки как есть — store сам сделает новый spread при апдейте
  store.update(map.value.id, {
    meta: snap.meta,
    waypoints: snap.waypoints,
    edges: snap.edges,
    stations: snap.stations,
    zones: snap.zones,
  })
  selectedNodes.value = []
  selectedEdges.value = []
  pickingStation.value = pendingEdgeStart.value = null
  if (selectedZoneId.value && !snap.zones.some((z) => z.id === selectedZoneId.value)) selectedZoneId.value = null
  syncFromStore()
}

const nextStationKind = ref('charge')

// === sync store <-> v-network-graph ===
function syncFromStore() {
  if (!map.value) return
  const wpIds = new Set(map.value.waypoints.map((w) => w.id))
  const stationIds = new Set((map.value.stations || []).map((s) => s.id))
  const edgeIds = new Set(map.value.edges.map((e) => e.id))
  const allIds = new Set([...wpIds, ...stationIds])

  for (const id of Object.keys(edges)) if (!edgeIds.has(id)) delete edges[id]
  for (const id of Object.keys(nodes)) if (!allIds.has(id)) delete nodes[id]
  for (const id of Object.keys(layouts.nodes)) if (!allIds.has(id)) delete layouts.nodes[id]

  for (const wp of map.value.waypoints) addNodeToGraph(wp)
  for (const s of map.value.stations || []) addStationToGraph(s)
  for (const e of map.value.edges) addEdgeToGraph(e)
}

// === Interactions ===
function eventToLayout(evt) {
  const e = evt?.event
  return e ? clientToLayout(e.clientX, e.clientY) : null
}

function onViewClick(evt) {
  if (!map.value) return
  if (evt.event?.button > 0) return
  // Клик, завершивший перетаскивание вершины зоны, — не клик по пустому месту
  if (Date.now() - lastZoneDragEnd < 300) return
  const pos = eventToLayout(evt)
  if (!pos) return
  if (tool.value === 'junction') return roads.place(pos)
  if (tool.value === 'route') {
    const near = nearestNode(pos.x, pos.y, NODE_SNAP_PX / zoomLevel.value)
    if (near) routeCheck.pick(near.id)
    return
  }
  if (tool.value === 'smooth') return
  // Origin и Calibrate работают с сырыми pixel-координатами (не snap)
  if (tool.value === 'set-origin') {
    handleSetOrigin(pos.x, pos.y)
    return
  }
  if (tool.value === 'calibrate') {
    handleCalibrateClick(pos.x, pos.y)
    return
  }
  if (pickingStation.value) return msg.info('Click a road point or press Esc')
  if (tool.value === 'measure') return measure(pos)
  const snapped = snapUV(pos.x, pos.y)
  if (tool.value === 'array') return placeArray(snapped)
  const u = snapped.u, v = snapped.v

  if (isPathTool(tool.value)) {
    shiftHeld.value = !!evt.event?.shiftKey
    onPathClick(pathTarget(pos))
  } else if (tool.value === 'zone' || tool.value === 'zone-rect') {
    addZoneDraftPoint(u, v)
  } else if (tool.value === 'node' || tool.value === 'batch-points' || tool.value === 'batch-lines') {
    createNodeAt(u, v)
  } else if (tool.value === 'station') {
    if (station.mode) station.pin(u,v)
    else createStationAt(u, v)
  } else if (tool.value === 'select') {
    selectedNodes.value = []
    selectedEdges.value = []
    selectedZoneId.value = zoneAt(pos.x, pos.y)
  }
}

// === Set Origin: тычок мыши = сюда мы кладём world (0, 0) ===
// Формула: pixelToWorld(meta, u, v, H) = (0, 0)
//   0 = origin.x + u * resolution → origin.x = -u * resolution
//   0 = origin.y + (H - v) * resolution → origin.y = -(H - v) * resolution
function handleSetOrigin(u, v) {
  if (!map.value) return
  const res = map.value.meta.resolution
  const H = map.value.height
  const newOrigin = [
    -u * res,
    -(H - v) * res,
    map.value.meta.origin[2] || 0,
  ]
  store.updateMeta(map.value.id, { origin: newOrigin })
  pushHistory()
  msg.success(`Origin set: (${newOrigin[0].toFixed(3)}, ${newOrigin[1].toFixed(3)}) m`)
  tool.value = 'select'
}

// Reset origin в левый-нижний угол карты — стандарт ROS/Nav2 для новой карты
function resetOriginBottomLeft() {
  if (!map.value) return
  store.updateMeta(map.value.id, { origin: [0, 0, map.value.meta.origin[2] || 0] })
  pushHistory()
  msg.success('Origin reset to lower-left corner of the map')
}

// === Calibrate: два клика → диалог "введи реальное расстояние в метрах" ===
// resolution пересчитывается: newRes = realMeters / pixelDistance
function handleCalibrateClick(u, v) {
  if (!pendingCalibrationStart.value) {
    pendingCalibrationStart.value = { u, v }
    msg.info('Click the second point — a known distance')
    return
  }
  const a = pendingCalibrationStart.value
  const dx = u - a.u
  const dy = v - a.v
  const pixDist = Math.sqrt(dx * dx + dy * dy)
  pendingCalibrationStart.value = null
  if (pixDist < 3) {
    msg.error('Points are too close — calibration cancelled')
    return
  }
  const input = prompt(
    `Distance between points: ${pixDist.toFixed(1)} px\n\n` +
    `Enter the REAL distance in meters:`
  )
  if (input === null) return
  const meters = parseFloat(input.replace(',', '.'))
  if (!isFinite(meters) || meters <= 0) {
    msg.error('Invalid number')
    return
  }
  const previous = map.value.meta.resolution
  const newRes = meters / pixDist
  store.updateMeta(map.value.id, { resolution: newRes })
  pushHistory()
  msg.success(
    `Resolution calibrated: ${newRes.toFixed(5)} m/px ` +
    `(was ${previous.toFixed(5)})`
  )
  tool.value = 'select'
}

// Do not invalidate the entire graph when only one object changed.
function placePoint(p) {
  const pos = layouts.nodes[p.id]
  if (pos?.x !== p.u || pos?.y !== p.v) layouts.nodes[p.id] = { x: p.u, y: p.v }
}
function addNodeToGraph(wp) {
  const name = wp.name || wp.id
  const old = nodes[wp.id]
  if (!old || old.name !== name || old.__kind !== 'waypoint') {
    nodes[wp.id] = { name, pointId: wp.id, __kind: 'waypoint' }
  }
  placePoint(wp)
}
function addStationToGraph(s) {
  const name = s.name || s.id
  const old = nodes[s.id]
  const meta = stationMeta(s)
  if (!old || old.name !== name || old.meta?.type !== meta.type) {
    nodes[s.id] = { name, pointId:s.id, color:meta.color, __kind:'station', meta }
  }
  placePoint(s)
}
function addEdgeToGraph(e) {
  const old = edges[e.id]
  if (old && old.source === e.from && old.target === e.to && old.cost === e.cost && old.maxSpeed === e.maxSpeed) return
  edges[e.id] = { source: e.from, target: e.to, name: e.id, cost: e.cost, maxSpeed: e.maxSpeed }
}

// Определяем нужно ли автосвязывать новую ноду с предыдущей выделенной:
// - batch-lines: всегда да (полилиния)
// - batch-points: всегда нет (только точки)
// - node: как в тумблере Fast Create
function shouldAutoConnect() {
  if (tool.value === 'batch-lines') return true
  if (tool.value === 'batch-points') return false
  return fastCreate.value
}

function createNodeAt(u, v) {
  const id = newNodeId()
  const wp = { id, u, v, name: id, description: '', mapId: '' }

  // Собираем возможные edges для fast-create
  const addedEdges = []
  if (shouldAutoConnect() && selectedNodes.value.length === 1) {
    const fromId = selectedNodes.value[0]
    const fromExists = map.value.waypoints.some((x) => x.id === fromId) ||
      (map.value.stations || []).some((s) => s.id === fromId)
    if (fromExists) {
      addedEdges.push(...newEdgesBetween(fromId, id))
    }
  }

  // Store update
  store.update(map.value.id, {
    waypoints: [...map.value.waypoints, wp],
    edges: [...map.value.edges, ...addedEdges],
  })

  // Incremental update reactive нод и edges — БЕЗ полного syncFromStore,
  // чтобы v-network-graph не терял свои внутренние references
  addNodeToGraph(wp)
  for (const e of addedEdges) addEdgeToGraph(e)

  // Selection после того как v-network-graph отрендерит новую ноду
  nextTick(() => { selectedNodes.value = [id] })
  pushHistory()
}

function createStationAt(u, v) {
  const id = newStationId()
  const station = {
    id, u, v, name: id, description: '',
    kind: nextStationKind.value,
    interactionNodeIds: [],
  }
  store.update(map.value.id, { stations: [...(map.value.stations || []), station] })
  addStationToGraph(station)
  choose('select')
  nextTick(() => { selectedNodes.value = [id] })
  pushHistory()
}

function makeEdge(fromId, toId) {
  return {
    id: fromId + '_' + toId,
    from: fromId,
    to: toId,
    cost: 0,
    maxSpeed: roadSpeed.value || 1,
  }
}

// Рёбра a → b (и b → a при Double Way), кроме уже существующих. id ребра — «откуда_куда»: та же пара узлов
// второй раз дала бы второе ребро с тем же id, и fms отклонил бы карту (duplicate edge id)
function newEdgesBetween(a, b) {
  const existing = new Set(map.value.edges.map((e) => e.id))
  const added = [makeEdge(a, b)]
  if (doubleWay.value) added.push(makeEdge(b, a))
  return added.filter(e => !map.value.edges.some(old => old.from === e.from && old.to === e.to))
    .map(e => ({ ...e, id: reserveEdgeId(e.from, e.to, existing) }))
}

function onNodeClick({ node, event }) {
  if (event?.button > 0) return
  if (tool.value === 'route') return routeCheck.pick(node)
  if (tool.value === 'junction') return roads.place(layouts.nodes[node])
  if (tool.value === 'smooth') return
  if (pickingStation.value) return pickApproach(node)
  if (tool.value === 'measure') return measure({ ...layouts.nodes[node] })
  if (tool.value === 'calibrate' || tool.value === 'set-origin') return onViewClick({ event })
  if (isPathTool(tool.value)) {
    const p = layouts.nodes[node]
    shiftHeld.value = !!event?.shiftKey
    if (p) onPathClick(pathPoint(p.x, p.y, node))
    return
  }
  if (tool.value === 'zone' || tool.value === 'zone-rect') {
    const p = layouts.nodes[node]
    if (p) addZoneDraftPoint(p.x, p.y)
    return
  }
  if (tool.value === 'edge') {
    if (!pendingEdgeStart.value) {
      pendingEdgeStart.value = node
      msg.info('Edge from ' + node + ' — click target')
    } else if (pendingEdgeStart.value !== node) {
      const added = newEdgesBetween(pendingEdgeStart.value, node)
      pendingEdgeStart.value = null
      if (!added.length) return msg.info('These nodes are already connected')
      store.update(map.value.id, { edges: [...map.value.edges, ...added] })
      for (const e of added) addEdgeToGraph(e)
      pushHistory()
    }
    return
  }
  if ((tool.value === 'node' || tool.value === 'batch-lines') && shouldAutoConnect() && selectedNodes.value.length === 1 && selectedNodes.value[0] !== node) {
    const added = newEdgesBetween(selectedNodes.value[0], node)
    if (!added.length) return
    store.update(map.value.id, { edges: [...map.value.edges, ...added] })
    for (const e of added) addEdgeToGraph(e)
    pushHistory()
  }
}

function onNodeDragEnd() {
  if (!map.value || tool.value !== 'select' || pickingStation.value) return
  function move(p) {
    const pos = layouts.nodes[p.id]
    if (!pos || (pos.x === p.u && pos.y === p.v)) return p
    const next = snapUV(pos.x, pos.y)
    layouts.nodes[p.id] = { x: next.u, y: next.v }
    return { ...p, ...next }
  }
  store.update(map.value.id, { waypoints: map.value.waypoints.map(move), stations: map.value.stations.map(move) })
  pushHistory()
}

// === Rubber-band multi-select через встроенный v-network-graph API ===
// Одноразовый режим: клик кнопки → следующий drag выделяет ноды в прямоугольнике,
// потом автоматически возвращаемся в normal.
function startBoxSelect() {
  if (!graph.value) return
  choose('select')
  try {
    graph.value.startBoxSelection({
      stop: 'pointerup',
      type: 'append',
      withShiftKey: 'invert',
    })
    msg.info('Draw a box to select nodes')
  } catch (e) {
    msg.error('Box selection unavailable: ' + e.message)
  }
}
function copySelected() {
  if (!selectedNodes.value.length) return msg.info('Select points to copy')
  clipboardItems.value = copyPoints(map.value, selectedNodes.value)
  msg.success('Copied ' + selectedNodes.value.length + ' points')
}
function pasteClipboard() {
  const clip = clipboardItems.value
  if (!clip.waypoints.length && !clip.stations.length) return
  tryEdit(() => {
    const next = pastePoints(map.value, clip, PASTE_OFFSET_PX)
    applyEdit({
      waypoints: [...map.value.waypoints, ...next.waypoints],
      stations: [...map.value.stations, ...next.stations],
      edges: [...map.value.edges, ...next.edges],
    })
    clipboardItems.value = next
    choose('select')
    nextTick(() => { selectedNodes.value = [...next.waypoints, ...next.stations].map(p => p.id) })
  })
}

function deleteSelected() {
  if (!map.value) return
  if (selectedZoneId.value) {
    store.update(map.value.id, { zones: (map.value.zones || []).filter((z) => z.id !== selectedZoneId.value) })
    selectedZoneId.value = null
    pushHistory()
    return
  }
  const nIds = new Set(selectedNodes.value)
  const eIds = new Set(selectedEdges.value)
  if (!nIds.size && !eIds.size) return
  if (nIds.size + eIds.size > 1 && !confirm('Delete the selection and its attached roads?')) return
  const wps = map.value.waypoints.filter((w) => !nIds.has(w.id))
  const remaining = map.value.stations.filter(s => !nIds.has(s.id))
  const linked = remaining.filter(s => s.interactionNodeIds.some(id => nIds.has(id)))
  if (linked.length && !confirm('Also remove approach links from ' + linked.map(s => s.id).join(', ') + '?')) return
  const sts = remaining.map(s => linked.includes(s) ? { ...s, interactionNodeIds: s.interactionNodeIds.filter(id => !nIds.has(id)) } : s)
  const es = map.value.edges.filter((e) => !eIds.has(e.id) && !nIds.has(e.from) && !nIds.has(e.to))
  store.update(map.value.id, { waypoints: wps, edges: es, stations: sts })
  selectedNodes.value = []
  selectedEdges.value = []
  syncFromStore()
  pushHistory()
}

function clearAll() {
  if (!confirm('Delete everything on this map?')) return
  pathDraft.value = null
  store.update(map.value.id, { waypoints: [], edges: [], stations: [], zones: [] })
  pendingEdgeStart.value = null
  zoneDraft.value = null
  selectedZoneId.value = null
  selectedNodes.value = []
  selectedEdges.value = []
  syncFromStore()
  pushHistory()
}

// === Grid step перерасчёт в layout-единицы ===
const gridIntervalInLayout = computed(() => {
  const res = map.value?.meta?.resolution || 0.05
  return Math.max(0.5, gridInterval.value / res)
})

const approachIds = computed(()=>new Set((map.value?.stations || []).flatMap(s=>s.interactionNodeIds)))
const orientedApproaches = computed(()=>new Set((map.value?.waypoints || [])
  .filter(w=>approachIds.value.has(w.id) && Number.isFinite(w.theta)).map(w=>w.id)))
const stationNames = computed(()=>stationLabels(map.value?.stations || [],1/zoomLevel.value))
const dynamicConfig = computed(() => ({
  ...graphConfigs,
  node: {
    ...graphConfigs.node,
    draggable: tool.value === 'select' && !pickingStation.value && !edit.mode && !station.mode,
    selectable: !pickingStation.value && ['node', 'batch-points', 'batch-lines', 'select', 'station'].includes(tool.value),
    normal: { ...graphConfigs.node.normal, radius: n => simplePoint(n) ? 2.5 : 5 },
    label: { ...graphConfigs.node.label, visible: n => showLabels.value && !simplePoint(n) &&
      (!orientedApproaches.value.has(n.pointId) || selectedIds.value.has(n.pointId) || !showNodeHints.value || showAllPoints.value) &&
      (n.__kind !== 'station' || stationNames.value.has(n.pointId) || selectedStation.value?.id===n.pointId) &&
      !(tool.value === 'route' && routeCheck.ids.includes(n.pointId)) &&
      (!dense.value || n.__kind === 'station' || selectedIds.value.has(n.pointId)) },
  },
  edge: {
    ...graphConfigs.edge,
    summarize: false,
    gap: 6,
    selectable: tool.value === 'select' && !pickingStation.value,
    label: { ...graphConfigs.edge.label, visible: showLabels.value && !dense.value },
  },
  view: {
    ...graphConfigs.view,
    mouseWheelZoomEnabled: false,
    grid: {
      ...graphConfigs.view.grid,
      visible: showGrid.value,
      interval: gridIntervalInLayout.value,
    },
  },
}))

const { xTicks, yTicks, originScreen, refresh } = useAxisTicks(graph, map)
const eventHandlers = {
  'view:zoom': refresh,
  'view:pan': refresh,
  'view:fit': refresh,
  'view:resize': refresh,
  'view:click': onViewClick,
  'view:contextmenu': evt => openContext(evt),
  'node:contextmenu': evt => openContext(evt),
  'edge:contextmenu': evt => openContext(evt),
  'view:dblclick': onViewDblClick,
  'node:click': onNodeClick,
  'edge:click': (evt) => {
    if (tool.value !== 'select' && tool.value !== 'edge') onViewClick(evt)
  },
  'node:dragend': onNodeDragEnd,
}

const backgroundImage = computed(() =>
  map.value ? {
    href: map.value.pgmDataUrl,
    x: 0, y: 0,
    width: map.value.width,
    height: map.value.height,
  } : null
)



// === Zoom controls ===
function zoomIn() {
  try { graph.value?.zoomIn() } catch {}
}
function zoomOut() {
  try { graph.value?.zoomOut() } catch {}
}
// Ставит зум 1:1 — 1 layout unit (1 пиксель карты) = 1 CSS-пиксель на экране.
// setViewBox width = SVG DOM width — тогда viewport покрывает столько unit,
// сколько пикселей у SVG-элемента.
function zoomOneToOne() {
  if (!graph.value) return
  try {
    const sizes = graph.value.getSizes()
    const w = sizes?.width || 800
    const h = sizes?.height || 600
    graph.value.setViewBox({ left: 0, top: 0, right: w, bottom: h })
  } catch {}
}

// === fit-to-map ===
function fitToMap() {
  if (!graph.value || !map.value) return
  stopZoom()
  const w = map.value.width, h = map.value.height
  try {
    const margin = Math.max(w, h) * 0.05
    graph.value.setViewBox({
      left: -margin,
      top: -margin,
      right: w + margin,
      bottom: h + margin,
    })
  } catch {}
}

// === Экспорт ===
// Проверка перед экспортом. errors → показать модалку с подтверждением
// или отказом. warnings → сообщение, но всё равно выгружаем.
function checkBeforeExport() {
  const v = validateMap(map.value)
  if (v.errors.length) {
    const list = v.errors.slice(0, 8).join('\n• ')
    const more = v.errors.length > 8 ? `\n… and ${v.errors.length - 8} more` : ''
    const ok = confirm(
      `Found ${v.errors.length} errors:\n\n• ${list}${more}\n\nExport anyway?`
    )
    return ok
  }
  if (v.warnings.length) {
    msg.warning(`Exported (${v.warnings.length} warnings — see Preview JSON)`)
  }
  return true
}
function doExportGeoJson() {
  if (!checkBeforeExport()) return
  const g = exportNav2GeoJson(map.value)
  downloadJson(`${map.value.name.replace(/\s+/g, '_')}.geojson`, g)
  msg.success(`Exported ${g.features.length} features`)
}
function doExportLif() {
  if (!checkBeforeExport()) return
  if (map.value.stations.some(stationSpec)) msg.warning('LIF omits station geometry. Use COMPASS JSON for a full backup.')
  const l = exportLif(map.value)
  downloadJson(`${map.value.name.replace(/\s+/g, '_')}.lif.json`, l)
  msg.success(`Exported LIF ${l.metaInformation.lifVersion}`)
}
function doExportZoneSet() {
  if (!checkBeforeExport()) return
  const zs = buildZoneSet(map.value)
  downloadJson(`${map.value.name.replace(/\s+/g, '_')}.zoneset.json`, zs)
  msg.success(`Exported ${zs.zones.length} zones`)
}
async function doExportLifMulti() {
  if (!store.maps.length) return
  // В списке карт нет графа — открываем все
  try { await Promise.all(store.maps.map(m => store.loadFull(m.id))) } catch (e) { return msg.error('Maps not loaded: ' + e.message) }
  const layouts = store.maps.map(m => store.get(m.id))
  if (layouts.some(m=>m.stations?.some(stationSpec))) msg.warning('LIF omits station geometry. Use COMPASS JSON for a full backup.')
  const l = exportLifMulti(layouts)
  downloadJson(`fleet-manager-multi.lif.json`, l)
  msg.success(`Exported multi-layout LIF: ${l.layouts.length} layouts`)
}
// PATCH /fms/maps/:id с версией, которую загрузили (store.save); в mock-режиме — в localStorage
// Последствия (тупик, отрезанная часть, робот теряет узел) — 409 CONFIRMATION_REQUIRED: спросить оператора (6.3)
function reviewSave() {
  const base = store.saved(map.value.id)
  if (base?.version !== map.value.version || conflictVersion.value) {
    conflictVersion.value ||= base?.version
    showConflict.value = true
  } else showReview.value = true
}
function startCopy() {
  showConflict.value = false
  showCopy.value = true
}
function copyCreated(created, source) {
  showCopy.value = false
  if (map.value === source && source.dirty) store.discard(source.id)
  if (conflictVersion.value) store.invalidate(source.id)
  switchMap(created.id)
}
async function saveToBackend() {
  showReview.value = false
  if (saving.value || !map.value) return
  const id = map.value.id
  saving.value = true
  try {
    const snapshot = map.value
    const saved = await risky((force) => store.save(id, { force, snapshot }), {
      title: 'Saving this map has consequences',
      positiveText: 'Save anyway',
    })
    if (!saved) return msg.info('Not saved')
    msg.success(`Saved v${saved.version}${api.getMockMode() ? ' (mock)' : ''}`)
  } catch (e) {
    if (route.params.id !== id) return
    if (e instanceof api.ApiError && e.code === 'VERSION_CONFLICT') {
      conflictVersion.value = e.details?.currentVersion ?? null
      showConflict.value = true
    } else if (e instanceof api.ApiError && e.code === 'INVALID_MAP') {
      msg.error(`Not saved: ${(e.details?.errors || [e.message]).join('; ')}`, { duration: 10000 })
    } else if (e instanceof api.ApiError) {
      msg.error(`Save failed: ${e.code} — ${e.message}`)
    } else {
      msg.error('Save failed: ' + (e.message || String(e)))
    }
  } finally {
    saving.value = false
  }
}

async function reloadFromServer() {
  if (saving.value) return
  const id = map.value.id
  saving.value = true
  try {
    await store.reload(id)
    if (id !== route.params.id) return
    showConflict.value = false
    conflictVersion.value = null
    resetTools()
    syncFromStore()
    pushHistory()
    fitToMap()
    msg.info('Map reloaded · v' + map.value.version)
  } catch (e) {
    msg.error('Draft kept. Reload failed · ' + e.message)
  } finally { saving.value = false }
}

async function openMap(id) {
  try {
    const draft = await store.open(id)
    if (route.params.id !== id) return false
    if (draft === 'restored') msg.info('Unsaved changes restored')
    if (draft === 'conflict') {
      conflictVersion.value = store.saved(id).version
      showConflict.value = true
    }
    return true
  } catch (e) {
    msg.error('Map not loaded: ' + (e.message || String(e)))
    router.replace({ name: 'maps' })
    return false
  }
}

// === Import LIF: подмена nodes/edges/stations на данные из JSON-файла ===
function doImportLif() {
  const source = map.value
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json,application/json'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      if (map.value !== source) return msg.warning('Map changed. Please select the file again.')
      const lif = JSON.parse(text)
      const layoutCount = Array.isArray(lif.layouts) ? lif.layouts.length : 0
      let layoutIdx = 0
      if (layoutCount > 1) {
        const names = lif.layouts.map((l, i) => `${i}: ${l.layoutName || l.layoutId || 'layout'}`).join('\n')
        const pick = prompt(
          `File contains ${layoutCount} layouts. Enter the index to import (0..${layoutCount - 1}):\n\n${names}`,
          '0'
        )
        if (pick === null) return
        layoutIdx = Math.max(0, Math.min(layoutCount - 1, parseInt(pick, 10) || 0))
      }
      const parsed = parseLif(lif, map.value, layoutIdx)
      const total = parsed.waypoints.length + parsed.stations.length
      const existing = map.value.waypoints.length + (map.value.stations?.length || 0)
      if (existing > 0 && !confirm(
        `Replace this map's content (layout "${parsed.layoutName || layoutIdx}")?\n\nCurrent: ${existing} nodes/stations.\nInside the file: ${total} (+ ${parsed.edges.length} edges).`
      )) return
      store.update(map.value.id, {
        waypoints: parsed.waypoints,
        edges: parsed.edges,
        stations: parsed.stations,
      })
      choose('select')
      clearSelection()
      syncFromStore()
      pushHistory()
      msg.success(`Imported LIF: ${parsed.waypoints.length} nodes, ${parsed.edges.length} edges, ${parsed.stations.length} stations`)
    } catch (e) {
      msg.error('Import failed: ' + e.message)
    }
  }
  input.click()
}
async function copyToClipboard(text, label) {
  try { await navigator.clipboard.writeText(text); msg.success(`${label} copied`) }
  catch { msg.error('Clipboard denied') }
}

// === Menu bar options ===
const fileMenu = [
  { label: 'Export COMPASS JSON', key: 'backup' },
  { label: 'Preview JSON', key: 'preview' },
  { type: 'divider' },
  { label: 'Import LIF…', key: 'import-lif' },
  { type: 'divider' },
  { label: 'Export Nav2 GeoJSON', key: 'export-geo' },
  { label: 'Export LIF (this map)', key: 'export-lif' },
  { label: 'Export multi-layout LIF (all maps)', key: 'export-lif-multi' },
  { label: 'Export zone set', key: 'export-zones' },
  { type: 'divider' },
  { label: '← Back to Maps', key: 'back' },
]
function onFileMenu(key) {
  if (key === 'backup') downloadMap(map.value)
  else if (key === 'preview') showPreview.value = true
  else if (key === 'import-lif') doImportLif()
  else if (key === 'export-geo') doExportGeoJson()
  else if (key === 'export-lif') doExportLif()
  else if (key === 'export-lif-multi') doExportLifMulti()
  else if (key === 'export-zones') doExportZoneSet()
  else if (key === 'back') router.push({ name: 'maps' })
}

const editMenu = [
  { label: 'Undo (Ctrl+Z)', key: 'undo' },
  { label: 'Redo (Ctrl+Y)', key: 'redo' },
  { type: 'divider' },
  { label: 'Copy points (Ctrl+C)', key: 'copy' },
  { label: 'Paste (Ctrl+V)', key: 'paste' },
  { label: 'Delete Selected (Del)', key: 'delete' },
  { label: 'Clear all', key: 'clear' },
]
function onEditMenu(key) {
  if (key === 'undo') undo()
  else if (key === 'redo') redo()
  else if (key === 'copy') copySelected()
  else if (key === 'paste') pasteClipboard()
  else if (key === 'delete') deleteSelected()
  else if (key === 'clear') clearAll()
}

const viewMenu = computed(() => [
  { label: (showAllPoints.value ? '✓ ' : '  ') + 'All intermediate points', key: 'toggle-points' },
  { label: (showLabels.value ? '✓ ' : '  ') + 'Labels', key: 'toggle-labels' },
  { label: (showGrid.value ? '✓ ' : '  ') + 'Grid', key: 'toggle-grid' },
  { label: (showBackground.value ? '✓ ' : '  ') + 'SLAM background', key: 'toggle-bg' },
  { label: (showZones.value ? '✓ ' : '  ') + 'Zones', key: 'toggle-zones' },
  { label: (showNodeHints.value ? '✓ ' : '  ') + 'Node orientation & tolerance', key: 'toggle-node-hints' },
  { label: (showCorridors.value ? '✓ ' : '  ') + 'Edge corridors', key: 'toggle-corridors' },
  { type: 'divider' },
  { label: 'Fit to map', key: 'fit' },
  { label: 'Reset origin → lower-left corner', key: 'reset-origin' },
])
function onViewMenu(key) {
  if (key === 'toggle-points') showAllPoints.value = !showAllPoints.value
  else if (key === 'toggle-labels') showLabels.value = !showLabels.value
  else if (key === 'toggle-grid') showGrid.value = !showGrid.value
  else if (key === 'toggle-bg') showBackground.value = !showBackground.value
  else if (key === 'toggle-zones') showZones.value = !showZones.value
  else if (key === 'toggle-node-hints') showNodeHints.value = !showNodeHints.value
  else if (key === 'toggle-corridors') showCorridors.value = !showCorridors.value
  else if (key === 'fit') fitToMap()
  else if (key === 'reset-origin') resetOriginBottomLeft()
}

// === Left sidebar lists ===
const filteredWaypoints = computed(() => {
  if (!map.value) return []
  const q = search.value.toLowerCase()
  return map.value.waypoints.filter((w) =>
    !q || w.id.toLowerCase().includes(q) || (w.name || '').toLowerCase().includes(q)
  )
})
const filteredStations = computed(() => {
  if (!map.value) return []
  const q = search.value.toLowerCase()
  return (map.value.stations || []).filter((s) =>
    !q || s.id.toLowerCase().includes(q) || (s.name || '').toLowerCase().includes(q) || stationMeta(s).label.toLowerCase().includes(q)
  )
})
const filteredZones = computed(() => {
  if (!map.value) return []
  const q = search.value.toLowerCase()
  return (map.value.zones || []).filter((z) =>
    !q || z.id.toLowerCase().includes(q) || (z.name || '').toLowerCase().includes(q) || z.type.toLowerCase().includes(q)
  )
})
const filteredEdges = computed(() => {
  if (!map.value) return []
  const q = search.value.toLowerCase()
  return map.value.edges.filter((e) => !q || e.id.toLowerCase().includes(q))
})

function selectNode(id) {
  selectedNodes.value = [id]
  selectedEdges.value = []
  tool.value = 'select'
  selectedZoneId.value = null
  panToNode(id)
}
function selectEdge(id) {
  selectedEdges.value = [id]
  selectedNodes.value = []
  tool.value = 'select'
  // Панимся к середине edge (усредняем позиции from/to)
  const e = map.value?.edges.find((x) => x.id === id)
  if (e) {
    const a = layouts.nodes[e.from]
    const b = layouts.nodes[e.to]
    if (a && b) panToLayout((a.x + b.x) / 2, (a.y + b.y) / 2)
  }
}
function selectZone(id) {
  tool.value = 'select'
  selectedZoneId.value = id
  selectedNodes.value = []
  selectedEdges.value = []
  const z = map.value?.zones?.find((x) => x.id === id)
  if (z?.vertices?.length) {
    const c = centroid(z.vertices.map((p) => ({ x: p.u, y: p.v })))
    panToLayout(c.x, c.y)
  }
}
function panToNode(id) {
  const p = layouts.nodes[id]
  if (p) panToLayout(p.x, p.y)
}
// Центрирует viewbox на заданной layout-точке, сохраняя текущий масштаб.
function panToLayout(x, y) {
  if (!graph.value) return
  try {
    const vb = graph.value.getViewBox()
    const w = vb.right - vb.left
    const h = vb.bottom - vb.top
    graph.value.setViewBox({
      left: x - w / 2,
      top: y - h / 2,
      right: x + w / 2,
      bottom: y + h / 2,
    })
  } catch {}
}

// === Right sidebar Edit form ===
const selectedWaypoint = computed(() => {
  if (selectedNodes.value.length !== 1) return null
  return map.value?.waypoints.find((w) => w.id === selectedNodes.value[0]) || null
})
const selectedStation = computed(() => {
  if (selectedNodes.value.length !== 1) return null
  return map.value?.stations?.find((s) => s.id === selectedNodes.value[0]) || null
})
const selectedEdge = computed(() => {
  if (selectedEdges.value.length !== 1) return null
  return map.value?.edges.find((e) => e.id === selectedEdges.value[0]) || null
})

const selectedWorld = computed(() => {
  const n = selectedWaypoint.value || selectedStation.value
  if (!n) return null
  return pixelToWorld(map.value.meta, n.u, n.v, map.value.height)
})
const connectedNodes = computed(() => {
  const n = selectedWaypoint.value || selectedStation.value
  if (!n) return []
  const set = new Set()
  for (const e of map.value.edges) {
    if (e.from === n.id) set.add(e.to)
    if (e.to === n.id) set.add(e.from)
  }
  return [...set]
})

// === Actions на ноде — редактор в components/editor/ActionListEditor.vue ===
function updateWaypointActions(newActions) {
  if (!selectedWaypoint.value) return
  const list = map.value.waypoints.map((w) =>
    w.id === selectedWaypoint.value.id ? { ...w, actions: newActions } : w
  )
  store.update(map.value.id, { waypoints: list })
  pushHistory()
}

function updateWaypointField(field, val) {
  if (!selectedWaypoint.value) return
  const list = map.value.waypoints.map((w) =>
    w.id === selectedWaypoint.value.id ? { ...w, [field]: val } : w
  )
  store.update(map.value.id, { waypoints: list })
  if (field === 'name') syncFromStore()
  pushHistory()
}
function updateStationField(field, val) {
  if (!selectedStation.value) return
  const list = map.value.stations.map((s) =>
    s.id === selectedStation.value.id ? { ...s, [field]: val } : s
  )
  store.update(map.value.id, { stations: list })
  pushHistory()
  syncFromStore()
}
// Patch от EdgePanel: undefined — удалить необязательный атрибут
function updateEdge(patch) {
  if (!selectedEdge.value) return
  const list = map.value.edges.map((e) => {
    if (e.id !== selectedEdge.value.id) return e
    const next = { ...e, ...patch }
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
    return next
  })
  store.update(map.value.id, { edges: list })
  pushHistory()
}
const selectedEdgeLength = computed(() => {
  if (!selectedEdge.value || !map.value) return null
  return edgeLengthMeters(map.value, selectedEdge.value, nodeLookup(map.value))
})

// Необязательные атрибуты узла v3. Углы в UI — градусы, в модели — мировые радианы.
function setWaypointOptional(field, value) {
  if (!selectedWaypoint.value) return
  const list = map.value.waypoints.map((w) => {
    if (w.id !== selectedWaypoint.value.id) return w
    const next = { ...w, [field]: value }
    if (value === undefined) delete next[field]
    return next
  })
  store.update(map.value.id, { waypoints: list })
  pushHistory()
}
const waypointThetaDeg = computed(() =>
  Number.isFinite(selectedWaypoint.value?.theta) ? Number(radToDeg(selectedWaypoint.value.theta).toFixed(1)) : null
)
const waypointAngleTolDeg = computed(() =>
  Number.isFinite(selectedWaypoint.value?.allowedDeviationTheta) ? Number(radToDeg(selectedWaypoint.value.allowedDeviationTheta).toFixed(1)) : null
)
function patchDeviationXY(patch) {
  const cur = selectedWaypoint.value?.allowedDeviationXY || { a: 0.1, b: 0.1, theta: 0 }
  setWaypointOptional('allowedDeviationXY', { ...cur, ...patch })
}

function renameWaypoint(newId) {
  if (!selectedWaypoint.value || !newId || newId === selectedWaypoint.value.id) return
  const safe = newId.trim()
  if (!safe || safe === selectedWaypoint.value.id) return
  if (map.value.waypoints.some((w) => w.id === safe) || map.value.stations?.some((s) => s.id === safe)) {
    return msg.error('ID must be unique')
  }
  const oldId = selectedWaypoint.value.id
  applyEdit(renameNode(map.value, oldId, safe))
  selectedNodes.value = [safe]
}
function removeConnectionTo(otherId) {
  const n = selectedWaypoint.value || selectedStation.value
  if (!n) return
  const es = map.value.edges.filter(
    (e) => !((e.from === n.id && e.to === otherId) || (e.to === n.id && e.from === otherId))
  )
  store.update(map.value.id, { edges: es })
  pushHistory()
  syncFromStore()
}

// === Клавиатура ===
function onKey(e) {
  if (!map.value) return
  const tag = e.target?.tagName
  if (showPreview.value || showHelp.value || showConflict.value || showCopy.value || showReview.value || saving.value) return
  if (context.value && e.key==='Escape') { context.value = null; return }
  if (station.mode) {
    if (e.key==='Escape') { station.cancel(); return }
    if (e.key==='Enter' && !['BUTTON','SELECT'].includes(tag)) { e.preventDefault(); station.apply(); return }
    if (!['INPUT','SELECT'].includes(tag)) return
  }
  if (edit.mode && (e.key==='Delete' || e.key==='Backspace') && tag!=='INPUT') { e.preventDefault(); return }
  if (edit.mode && e.key==='Escape') { edit.cancel(); return }
  if (edit.mode && e.key==='Enter' && !['BUTTON','SELECT'].includes(tag)) {
    e.preventDefault()
    edit.apply()
    return
  }
  if (exact.value && e.key==='Escape') { exact.value = false; return }
  if (exact.value && e.key==='Enter' && !['BUTTON','SELECT'].includes(tag)) {
    e.preventDefault()
    placeExact()
    return
  }
  if (['route','smooth','junction'].includes(tool.value) && e.key === 'Escape') { choose('select'); return }
  if (['junction','smooth'].includes(tool.value) && e.key === 'Enter' && tag !== 'BUTTON') {
    e.preventDefault()
    tryEdit(roads.apply)
    return
  }
  if (e.key === 'Escape' && pickingStation.value) { pickingStation.value = null; return }
  if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    e.preventDefault(); undo(); return
  }
  if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
      ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')) {
    e.preventDefault(); redo(); return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
    e.preventDefault(); copySelected(); return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
    e.preventDefault(); pasteClipboard(); return
  }
  if (zoneDraft.value && e.key === 'Backspace') {
    e.preventDefault()
    zoneDraft.value = { ...zoneDraft.value, points: zoneDraft.value.points.slice(0, -1) }
    if (!zoneDraft.value.points.length) zoneDraft.value = null
    return
  }
  if (zoneDraft.value && e.key === 'Enter') {
    e.preventDefault(); finishZoneDraft(); return
  }
  if (pathDraft.value && (e.key === 'Enter' || e.key === 'Escape')) {
    e.preventDefault(); pathDraft.value = null; return
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault(); deleteSelected()
  } else if (e.key === 'Escape') {
    pendingEdgeStart.value = null
    pendingCalibrationStart.value = null
    if (zoneDraft.value) { zoneDraft.value = null; return }
    choose('select')
    clearSelection()
  } else if (e.key === 'm') startBoxSelect()
  else if (e.key === '?') showHelp.value = true
  else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
    const key = { p: 'route', j: 'junction', c: 'smooth', v: 'select', z: 'zone', r: 'zone-rect', n: 'node', b: 'batch-points',
      l: 'batch-lines', e: 'edge', w: 'road', a: 'arc', s: 'station', o: 'set-origin',
      k: 'calibrate', i: 'array', d: 'measure' }[e.key]
    if (key) choose(key)
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKey)
  const id = route.params.id
  if (!(await openMap(id)) || route.params.id !== id) return
  syncFromStore()
  pushHistory()
  await nextTick()
  if (id === route.params.id) fitToMap()
})
onBeforeUnmount(() => {
  store.flushDrafts()
  window.removeEventListener('keydown', onKey)
})

// Курсор в мировых координатах — через translateFromDomToSvgCoordinates
const cursorWorld = ref(null)
function onGraphMouseMove(evt) {
  if (!map.value || !graph.value) return
  try {
    // Ищем ближайший SVG target — offsetX/Y относительно svg-корня графа
    const svgEl = evt.currentTarget?.querySelector('svg')
    if (!svgEl) return
    const rect = svgEl.getBoundingClientRect()
    const svgPt = graph.value.translateFromDomToSvgCoordinates({
      x: evt.clientX - rect.left,
      y: evt.clientY - rect.top,
    })
    pointer.value = svgPt
    cursorWorld.value = pixelToWorld(map.value.meta, svgPt.x, svgPt.y, map.value.height)
    cursorLayout.value = zoneDraft.value ? snapUV(svgPt.x, svgPt.y) : null
    pathCursor.value = isPathTool(tool.value) && pathDraft.value ? pathTarget(svgPt) : null
    shiftHeld.value = evt.shiftKey
  } catch {}
}

// Selector карт для переключения
const allMapsOptions = computed(() => store.maps.map(m => ({ label: m.name, value: m.id })))
function switchMap(id) {
  if (id && id !== map.value?.id) router.replace({ name: 'map-editor', params: { id } })
}



// ============================================================================
// Дороги: прямая (W) и дуга (A). Вершины ставятся с плотностью nodesPerM по всей длине,
// рёбра — между соседними вершинами. Конец участка становится началом следующего
// вместе с направлением, поэтому прямая → дуга → прямая стыкуются без излома.
// ============================================================================

const nodesPerM = ref(1)                 // узлов на метр дороги (шаг = 1 / nodesPerM м)
// [m] радиус поворотов: W скругляет им каждый поворот дороги, A строит поворот этого радиуса.
// Пусто — у W острые углы, у A радиус задаёт клик.
const turnRadius = ref(2)
// Сколько узлов на дуге (оба конца включены). Пусто — по плотности nodesPerM.
const arcPoints = ref(13)
const joinCrossings = ref(true)
const ARC_MAX_RAD = Math.PI / 2          // дуга инструмента A — не больше 90°
const NODE_SNAP_PX = 12   // клик ближе этого (в экранных px) к узлу — клик по узлу
const ROAD_SNAP_RAD = degToRad(15)       // Shift — направление кратно 15°
const ROAD_KEEP_RAD = degToRad(4)        // почти по продолжению → строго по продолжению
// Черновик: { start: { x, y, nodeId }, dir: {x, y} | null, end: { x, y, nodeId } | null }
// dir — направление, в котором дорога выходит из start; end — конец дуги по трём точкам.
const pathDraft = ref(null)
const pathCursor = ref(null)
const guides = ref(true)
const snapNetwork = computed(() => junctionNetwork(map.value))
const exact = ref(false)
const dimensions = reactive({ length:5, angle:0 })
const numericEnd = computed(() => exact.value && pathDraft.value && map.value
  ? exactTarget(pathDraft.value.start,dimensions.length,dimensions.angle,map.value.meta.resolution,snapNetwork.value.points) : null)
function placeExact() {
  if (!numericEnd.value || !pathPreview.value?.dots.length) return
  onPathClick(numericEnd.value)
  pathCursor.value = null
}
watch([tool, pathDraft], () => { exact.value = false })
const shiftHeld = ref(false)

const isPathTool = (t) => t === 'road' || t === 'arc'
const turnRadiusPx = computed(() => (turnRadius.value > 0 ? turnRadius.value / (map.value?.meta?.resolution || 0.05) : 0))
const roadStepPx = computed(() => Math.max(0.5, 1 / (nodesPerM.value || 1) / (map.value?.meta?.resolution || 0.05)))
const pathPoint = (x, y, nodeId = null) => ({ x, y, nodeId })
const arcSample = (arc) => sampleArc(arc, roadStepPx.value, undefined, arcPoints.value || 0)

// Свободные id для пачки новых узлов: newNodeId() смотрит в store, а он обновится только после commit.
function reserveNodeIds(count, current = map.value) {
  const taken = new Set([...current.waypoints.map((w) => w.id), ...(current.stations || []).map((s) => s.id)])
  const out = []
  let next = newNodeId()
  while (out.length < count) {
    if (!taken.has(next)) { out.push(next); taken.add(next) }
    const m = next.match(/^n(\d+)$/)
    next = sequentialIds.value && m ? 'n' + String(+m[1] + 1).padStart(3, '0') : newNodeId()
  }
  return out
}

// Направление, в котором дорога выходит из узла: продолжение его единственного ребра.
function nodeTangent(nodeId) {
  const p = layouts.nodes[nodeId]
  if (!p) return null
  const others = new Set()
  for (const e of map.value.edges) {
    if (e.to === nodeId) others.add(e.from)
    if (e.from === nodeId) others.add(e.to)
  }
  if (others.size !== 1) return null
  const q = layouts.nodes[[...others][0]]
  return q ? unitVector(q, p) : null
}

function nearestNode(x, y, maxDist) {
  let best = null
  for (const id in layouts.nodes) {
    const p = layouts.nodes[id]
    if (Math.abs(p.x - x) > maxDist || Math.abs(p.y - y) > maxDist) continue
    const d = Math.hypot(p.x - x, p.y - y)
    if (d <= maxDist && (!best || d < best.d)) best = { id, x: p.x, y: p.y, d }
  }
  return best
}

function pathTarget(pos) {
  const distance = NODE_SNAP_PX / (zoomLevel.value || 1)
  const node = nearestNode(pos.x, pos.y, distance)
  if (node) return { ...pathPoint(node.x,node.y,node.id), kind:'Point' }
  if (tool.value==='road' && guides.value && joinCrossings.value) {
    const snap = roadSnap(snapNetwork.value,pos,pathDraft.value?.start,distance*.65)
    if (snap) return snap
  }
  if (joinCrossings.value && !(tool.value==='road' && guides.value)) {
    const road = nearestRoadPoint(map.value, pos, distance * 0.65)
    if (road) return { ...pathPoint(road.x, road.y), onRoad: true }
  }
  const { u, v } = snapUV(pos.x, pos.y)
  return pathPoint(u, v)
}

// Поворот в начале нового прямого участка (W с радиусом): дуга между приходящей
// дорогой и участком start → end. null — поворота нет (продолжение прямо или разворот).
function roadTurn(d, end) {
  if (!autoRound.value || !turnRadiusPx.value || !d.dir || !d.straightLen) return null
  const u = unitVector(d.start, end)
  if (!u || u.x * d.dir.x + u.y * d.dir.y > Math.cos(degToRad(1))) return null
  const back = d.straightLen
  const from = { x: d.start.x - d.dir.x * back, y: d.start.y - d.dir.y * back }
  const reach = joinCrossings.value ? distanceToFirstCrossing(map.value, d.start, end) : Math.hypot(end.x - d.start.x, end.y - d.start.y)
  const limit = { x: d.start.x + u.x * reach, y: d.start.y + u.y * reach }
  let f = filletCorner(from, d.start, limit, turnRadiusPx.value)
  if (f.error === 'too-big' && f.maxR > 1e-6) f = filletCorner(from, d.start, limit, f.maxR)
  return f.error ? null : f
}

// Точки участка от start до target. null — участок не определён;
// pending — дуге без направления нужна ещё точка (пока показываем хорду).
function pathSegment(target, shift) {
  const d = pathDraft.value
  if (!d || !target) return null
  if (tool.value === 'road') {
    let end = target
    if (!target.nodeId && !target.onRoad && !target.exact) {
      const right = d.dir && { x: -d.dir.y, y: d.dir.x }
      const snapped = shift ? snapDirection(d.start, target, ROAD_SNAP_RAD) : guides.value && d.dir && (
        snapToRay(d.start, d.dir, target, ROAD_KEEP_RAD) ||
        snapToRay(d.start, right, target, ROAD_KEEP_RAD) ||
        snapToRay(d.start, { x: -right.x, y: -right.y }, target, ROAD_KEEP_RAD)
      )
      if (snapped) {
        const along = d.dir && (snapped.x-d.start.x)*d.dir.x+(snapped.y-d.start.y)*d.dir.y
        end = { ...pathPoint(snapped.x,snapped.y), kind:shift ? '15° snap' : Math.abs(along)<1e-6 ? 'Perpendicular' : 'Extension' }
      } else if (guides.value && !shift && !snapToGrid.value) {
        const tolerance = 5 / zoomLevel.value
        end = pathPoint(Math.abs(target.x - d.start.x) < tolerance ? d.start.x : target.x,
          Math.abs(target.y - d.start.y) < tolerance ? d.start.y : target.y)
      }
    }
    const length = Math.hypot(end.x - d.start.x, end.y - d.start.y)
    if (length < (target.exact ? 1e-6 : 1)) return null
    if (length / roadStepPx.value > 2000) return { tooLong: true, end, points: [d.start, end], pending: true }
    const turn = target.exact ? null : roadTurn(d, end)
    return {
      points: sampleSegment(d.start, end, roadStepPx.value),
      end,
      dir: unitVector(d.start, end),
      // Для превью: как участок будет выглядеть после скругления поворота
      preview: turn ? [...arcSample(turn.arc), ...(
        Math.hypot(turn.t2.x - end.x, turn.t2.y - end.y) > 1e-6 ? sampleSegment(turn.t2, end, roadStepPx.value).slice(1) : []
      )] : null,
      radiusPx: turn?.arc.r,
      sweep: turn?.arc.sweep,
      turn: !!turn,
    }
  }
  // Заданный радиус: сторона поворота — по курсору, угол кратен 15° (Shift — любой).
  // Без направления сначала кликают, куда робот выезжает из начальной точки.
  if (turnRadiusPx.value) {
    if (!d.dir) return { points: [d.start, target], end: target, pending: true }
    const fixed = arcFixedRadius(d.start, d.dir, target, turnRadiusPx.value, shift ? 0 : ROAD_SNAP_RAD, ARC_MAX_RAD)
    if (!fixed) return null
    const e = arcPoint(fixed, 1)
    return {
      points: arcSample(fixed),
      end: pathPoint(e.x, e.y),
      dir: arcEndDirection(fixed),
      radiusPx: fixed.r,
      sweep: fixed.sweep,
    }
  }
  if (!d.dir && !d.end) return { points: [d.start, target], end: target, pending: true }
  const raw = d.dir ? arcTangent(d.start, d.dir, target) : arcThrough3(d.start, target, d.end)
  if (!raw) return null
  const arc = clampArcSweep(raw, ARC_MAX_RAD)
  const clamped = arc !== raw
  const e = arcPoint(arc, 1)
  return {
    points: arcSample(arc),
    end: clamped ? pathPoint(e.x, e.y) : (d.dir ? target : d.end),
    dir: arcEndDirection(arc),
    radiusPx: arc.r,
    sweep: arc.sweep,
  }
}

function onPathClick(p) {
  if (exact.value && !p.exact) return
  const d = pathDraft.value
  if (!d) {
    pathDraft.value = {
      start: p, dir: p.nodeId ? nodeTangent(p.nodeId) : null, end: null,
      straightLen: p.nodeId ? straightRoadReach(map.value, p.nodeId) : 0,
    }
    selectedZoneId.value = null
    return
  }
  if (tool.value === 'arc' && !d.dir && turnRadiusPx.value) {
    const dir = unitVector(d.start, p)
    if (dir) pathDraft.value = { ...d, dir }
    return
  }
  if (tool.value === 'arc' && !d.dir && !d.end) {
    if (Math.hypot(p.x - d.start.x, p.y - d.start.y) >= 1) pathDraft.value = { ...d, end: p }
    return
  }
  const seg = pathSegment(p, shiftHeld.value)
  if (!seg) {
    if (tool.value === 'arc') msg.info('The point is straight ahead — use Straight road (W)')
    return
  }
  if (seg.tooLong) return msg.warning('More than 2000 points. Increase point spacing or shorten the section.')
  if (seg.pending) return
  const endId = commitPath(seg, d.start)
  if (!endId) return
  pushHistory()
  pathDraft.value = {
    start: pathPoint(seg.end.x, seg.end.y, endId), dir: seg.dir, end: null,
    straightLen: tool.value === 'road' ? straightRoadReach(map.value, endId, seg.dir) : 0,
  }
}

// Скругляет поворот дороги в узле радиусом turnRadius (или меньшим, если прямые короткие).
// Возвращает, сколько прямой съела дуга с каждой стороны (px).
function roundTurnAt(current, nodeId) {
  const c = cornerAt(current, nodeId)
  if (!c) return null
  const res = current.meta.resolution
  const r = Math.min(turnRadiusPx.value, c.maxRPx)
  const out = roundCorner(current, nodeId, r, roadStepPx.value, n => reserveNodeIds(n, current), arcPoints.value || 0)
  return out.error ? null : { ...out, radiusM: r * res }
}

// Создаёт узлы и рёбра по точкам участка; концы — существующие узлы (nodeId) или новые.
// Возвращает id последнего узла.
function commitPath({ points, end, turn }, start) {
  const pts = [start, ...points.slice(1, -1), end]
  const ids = reserveNodeIds(pts.filter((p) => !p.nodeId).length)
  let nextId = 0
  const newWps = []
  const chain = pts.map((p) => {
    if (p.nodeId) return p.nodeId
    const id = ids[nextId++]
    newWps.push({ id, u: p.x, v: p.y, name: id, description: '', mapId: '' })
    return id
  })
  const current = map.value
  const existing = new Set(current.edges.map((e) => e.id))
  const pairs = new Set(current.edges.map(e => JSON.stringify([e.from,e.to])))
  const newEdges = []
  const add = (from, to) => {
    const pair = JSON.stringify([from,to])
    if (from === to || pairs.has(pair)) return
    pairs.add(pair)
    newEdges.push({ ...makeEdge(from, to), id: reserveEdgeId(from, to, existing) })
  }
  for (let i = 1; i < chain.length; i++) {
    add(chain[i - 1], chain[i])
    if (doubleWay.value) add(chain[i], chain[i - 1])
  }
  if (!newEdges.length) { msg.info('These points are already connected'); return null }
  const protectedIds = joinCrossings.value
    ? new Set([...current.waypoints, ...(current.stations || [])].map(node => node.id))
    : undefined
  let updated = {
    ...current, waypoints: [...current.waypoints, ...newWps], edges: [...current.edges, ...newEdges],
  }
  let last = chain[chain.length - 1]
  if (joinCrossings.value) {
    updated = connectRoadCrossings(updated, newEdges, reserveNodeIds, protectedIds)
    if (updated.error) return showCrossingError(updated.error)
    last = updated.replacements?.get(last) || last
  }
  if (turn) {
    const rounded = roundTurnAt(updated, start.nodeId)
    if (rounded) {
      const oldEdges = new Set(updated.edges)
      const roundGraph = { ...updated, waypoints: rounded.waypoints, edges: rounded.edges }
      updated = joinCrossings.value ? connectRoadCrossings(
        roundGraph, rounded.edges.filter(e => !oldEdges.has(e)), reserveNodeIds, protectedIds,
      ) : roundGraph
      if (updated.error) return showCrossingError(updated.error)
      last = updated.replacements?.get(last) || last
      if (rounded.radiusM < turnRadius.value - 1e-6) msg.warning(`Turn radius reduced to ${rounded.radiusM.toFixed(2)} m`)
    }
  }
  store.update(current.id, { waypoints: updated.waypoints, edges: updated.edges })
  syncFromStore()
  clearSelection()
  return last
}

function showCrossingError(error) {
  msg.warning(error === 'crossing-trajectory'
    ? 'Cannot split a road with a custom trajectory'
    : 'Overlapping nodes at the crossing. Move them apart or connect the roads to one node.')
  return null
}

// Прямая ↔ дуга продолжают ту же цепочку, другие инструменты её сбрасывают
watch(tool, (t, prev) => {
  if (isPathTool(t) && isPathTool(prev) && pathDraft.value) pathDraft.value = { ...pathDraft.value, end: null }
  else pathDraft.value = null
})

const pathPreview = computed(() => {
  const d = pathDraft.value
  if (!d || !isPathTool(tool.value)) return null
  const cur = exact.value ? numericEnd.value : pathCursor.value
  const seg = cur ? pathSegment(cur, shiftHeld.value) : null
  const points = seg?.preview || seg?.points || []
  const res = map.value.meta.resolution
  let lengthM = 0
  for (let i = 1; i < points.length; i++) {
    lengthM += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y) * res
  }
  return {
    start: d.start,
    end: seg?.end || cur,
    anchor: d.end,
    polyline: points.map(p => `${p.x},${p.y}`).join(' '),
    dots: seg?.pending ? [] : points,
    pending: !!seg?.pending,
    tooLong: !!seg?.tooLong,
    lengthM,
    angle: seg?.dir ? radToDeg(Math.atan2(-seg.dir.y, seg.dir.x)) : null,
    radiusM: seg?.radiusPx ? seg.radiusPx * res : null,
    turnDeg: seg?.sweep ? Math.round(Math.abs(radToDeg(seg.sweep))) : null,
  }
})

const pathToolHint = computed(() => {
  if (!isPathTool(tool.value)) return ''
  const d = pathDraft.value
  const pv = pathPreview.value
  if (!d) {
    if (joinCrossings.value) return 'click the start point, a node, or a road to start a branch'
    return tool.value === 'road' ? 'click the start point or a node' : 'click the start point or the end of a road'
  }
  if (pv?.tooLong) return 'More than 2000 points · increase spacing or shorten the section'
  const len = pv?.lengthM ? `${pv.lengthM.toFixed(2)} m` : ''
  if (tool.value === 'road') {
    const turn = pv?.radiusM ? `turn R ${pv.radiusM.toFixed(2)} m · ${pv.turnDeg}° · ` : ''
    return `${turn}${len} — click to place · Shift — 15° steps · Esc — finish`
  }
  const r = pv?.radiusM ? `R ${pv.radiusM.toFixed(2)} m · ${pv.turnDeg}° · ${len}` : ''
  if (turnRadiusPx.value) {
    if (!d.dir) return 'click the direction the robot leaves the start point'
    return `${r} — move to the side of the turn, click · Shift — any angle · Esc — finish`
  }
  if (d.dir) return `${r} — click the end of the turn · Esc — finish`
  if (!d.end) return 'click the end of the turn'
  return `${r} — click a point the arc passes through`
})

// --- Скругление угла в выбранном узле (lib/roadEdit.js) ---
// Угол ищется вдоль прямых участков дороги, поэтому радиус ограничен их длиной, а не шагом вершин.
const filletRadius = ref(2)   // [m]

const selectedTurn = computed(() => selectedWaypoint.value && tool.value === 'select'
  ? sampledTurn(map.value, selectedWaypoint.value.id) : null)
watch(selectedTurn, turn => {
  if (turn) filletRadius.value = Number((turn.radius * map.value.meta.resolution).toFixed(4))
})
const adjustedTurn = computed(() => selectedTurn.value
  ? resizeTurn(selectedTurn.value, filletRadius.value / map.value.meta.resolution) : null)

const cornerInfo = computed(() => {
  const w = selectedWaypoint.value
  if (!w || !map.value) return null
  if (selectedTurn.value) {
    return { maxR: selectedTurn.value.maxRadius * map.value.meta.resolution, sampled: true }
  }
  const c = cornerAt(map.value, w.id)
  return c ? { legs: c.legs, maxR: c.maxRPx * map.value.meta.resolution, deg: Math.round(radToDeg(Math.PI - c.theta)) } : null
})

function roundSelectedCorner() {
  const w = selectedWaypoint.value
  if (!w) return
  const res = map.value.meta.resolution
  if (selectedTurn.value) {
    if (!adjustedTurn.value) return msg.error('Choose a smaller radius to keep both straight approaches.')
    const moved = new Map(adjustedTurn.value.map(p => [p.id, p]))
    applyEdit({ waypoints: map.value.waypoints.map(n => {
      const p = moved.get(n.id)
      return p ? { ...n, u: p.x, v: p.y } : n
    }) })
    return
  }
  const r = roundCorner(map.value, w.id, (filletRadius.value || 0) / res, roadStepPx.value, reserveNodeIds, arcPoints.value || 0)
  if (r.error === 'too-big') {
    msg.error(`Radius is too big for this corner — max ${(r.maxRPx * res).toFixed(2)} m`)
    return
  }
  if (r.error) return
  store.update(map.value.id, { waypoints: r.waypoints, edges: r.edges })
  syncFromStore()
  pushHistory()
  msg.success(`Corner rounded: R ${Number(filletRadius.value).toFixed(2)} m`)
}

// ============================================================================
// Зоны (VDA 5050 v3, 6.4): рисование, выбор, перетаскивание вершин, отрисовка
// ============================================================================

const selectedZoneId = ref(null)
const nextZoneType = ref('BLOCKED')
// Черновик: { kind: 'poly' | 'rect', points: [{ u, v }] }
const zoneDraft = ref(null)
const cursorLayout = ref(null)   // курсор в пикселях карты, пока рисуем зону
const zoomLevel = ref(1)
const showZones = ref(true)
const showNodeHints = ref(true)
const showCorridors = ref(true)
let lastZoneDragEnd = 0

const selectedZone = computed(() =>
  selectedZoneId.value ? (map.value?.zones || []).find((z) => z.id === selectedZoneId.value) || null : null
)

// Выбор узла/ребра снимает выбор зоны
watch([selectedNodes, selectedEdges], ([n, e]) => {
  if (n.length || e.length) selectedZoneId.value = null
})
// Смена инструмента или карты сбрасывает черновик
watch(tool, () => { zoneDraft.value = null })
watch(() => route.params.id, async id => {
  store.flushDrafts()
  showCopy.value = showConflict.value = showReview.value = false
  conflictVersion.value = null
  resetTools()
  if (!id || !(await openMap(id)) || route.params.id !== id) return
  syncFromStore()
  pushHistory()
  await nextTick()
  fitToMap()
})

function newZoneId() {
  const existing = new Set((map.value?.zones || []).map((z) => z.id))
  let max = 0
  for (const id of existing) {
    const m = id.match(/^z(\d+)$/)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  return 'z' + String(max + 1).padStart(3, '0')
}

// Зона под точкой: самая маленькая из содержащих (чтобы достать вложенную)
function zoneAt(u, v) {
  if (!showZones.value) return null
  let best = null
  let bestArea = Infinity
  for (const z of map.value?.zones || []) {
    const poly = (z.vertices || []).map((p) => ({ x: p.u, y: p.v }))
    if (poly.length < 3 || !pointInPolygon({ x: u, y: v }, poly)) continue
    const a = Math.abs(signedArea(poly))
    if (a < bestArea) { best = z.id; bestArea = a }
  }
  return best
}

function addZoneDraftPoint(u, v) {
  const kind = tool.value === 'zone-rect' ? 'rect' : 'poly'
  if (!zoneDraft.value) {
    zoneDraft.value = { kind, points: [{ u, v }] }
    selectedZoneId.value = null
    return
  }
  const pts = zoneDraft.value.points
  if (kind === 'rect') {
    zoneDraft.value = { kind, points: [pts[0], { u, v }] }
    finishZoneDraft()
    return
  }
  // Клик рядом с первой вершиной замыкает полигон
  const first = pts[0]
  const tol = 10 / (zoomLevel.value || 1)
  if (pts.length >= 3 && Math.hypot(u - first.u, v - first.v) < tol) {
    finishZoneDraft()
    return
  }
  zoneDraft.value = { kind, points: [...pts, { u, v }] }
}

// Браузер шлёт dblclick и на два быстрых клика по РАЗНЫМ углам — тогда это не
// "завершить", а просто быстрое рисование. Завершаем, только если два последних
// клика легли в одну точку.
function onViewDblClick() {
  const d = zoneDraft.value
  if (d?.kind !== 'poly' || d.points.length < 4) return
  const [p, q] = d.points.slice(-2)
  if (Math.hypot(p.u - q.u, p.v - q.v) < 4 / (zoomLevel.value || 1)) finishZoneDraft()
}

function finishZoneDraft() {
  const d = zoneDraft.value
  if (!d || !map.value) return
  let vertices
  if (d.kind === 'rect') {
    if (d.points.length < 2) return
    const [a, b] = d.points
    if (Math.abs(a.u - b.u) < 1 || Math.abs(a.v - b.v) < 1) {
      msg.error('Rectangle is too small')
      zoneDraft.value = null
      return
    }
    vertices = rectFromCorners({ x: a.u, y: a.v }, { x: b.u, y: b.v }).map((p) => ({ u: p.x, v: p.y }))
  } else {
    // Двойной клик добавляет две одинаковые точки — убираем почти совпадающие соседние
    vertices = []
    for (const p of d.points) {
      const prev = vertices[vertices.length - 1]
      if (!prev || Math.hypot(p.u - prev.u, p.v - prev.v) > 0.5) vertices.push(p)
    }
    const f = vertices[0]
    const l = vertices[vertices.length - 1]
    if (vertices.length > 1 && Math.hypot(f.u - l.u, f.v - l.v) < 0.5) vertices.pop()
    if (vertices.length < 3) {
      msg.error('A zone needs at least 3 corners')
      return
    }
  }
  const zone = { id: newZoneId(), type: nextZoneType.value, name: '', vertices, ...zoneDefaults(nextZoneType.value) }
  store.update(map.value.id, { zones: [...(map.value.zones || []), zone] })
  zoneDraft.value = null
  cursorLayout.value = null
  selectedNodes.value = []
  selectedEdges.value = []
  tool.value = 'select'
  selectedZoneId.value = zone.id
  pushHistory()
}

function updateZone(next) {
  if (!map.value) return
  store.update(map.value.id, { zones: (map.value.zones || []).map((z) => (z.id === next.id ? next : z)) })
}
function updateZoneWithHistory(next) {
  updateZone(next)
  pushHistory()
}

// --- Перетаскивание вершин / всей зоны ---
const mainRef = ref(null)
const dragVertices = ref(null)   // вершины выбранной зоны во время drag
let dragState = null

function clientToLayout(clientX, clientY) {
  const svgEl = mainRef.value?.querySelector('svg')
  if (!svgEl || !graph.value) return null
  const rect = svgEl.getBoundingClientRect()
  try {
    return graph.value.translateFromDomToSvgCoordinates({ x: clientX - rect.left, y: clientY - rect.top })
  } catch { return null }
}

function startZoneDrag(evt, mode, index) {
  if (evt.button !== 0) return
  const z = selectedZone.value
  const start = clientToLayout(evt.clientX, evt.clientY)
  if (!z || !start) return
  dragState = { mode, index, start, orig: z.vertices.map((p) => ({ ...p })) }
  dragVertices.value = dragState.orig
  window.addEventListener('pointermove', onZoneDragMove)
  window.addEventListener('pointerup', onZoneDragEnd, { once: true })
}

function onZoneDragMove(evt) {
  if (!dragState) return
  const p = clientToLayout(evt.clientX, evt.clientY)
  if (!p) return
  if (dragState.mode === 'vertex') {
    const s = snapUV(p.x, p.y)
    dragVertices.value = dragState.orig.map((q, i) => (i === dragState.index ? { ...q, u: s.u, v: s.v } : q))
  } else {
    // Сдвиг всей зоны: привязываем к сетке первую вершину, остальные — тем же сдвигом
    const du = p.x - dragState.start.x
    const dv = p.y - dragState.start.y
    const a = dragState.orig[0]
    const s = snapUV(a.u + du, a.v + dv)
    dragVertices.value = dragState.orig.map((q) => ({ ...q, u: q.u + (s.u - a.u), v: q.v + (s.v - a.v) }))
  }
}

function onZoneDragEnd() {
  window.removeEventListener('pointermove', onZoneDragMove)
  if (dragState && dragVertices.value && selectedZone.value) {
    const changed = dragVertices.value.some((p, i) => p.u !== dragState.orig[i].u || p.v !== dragState.orig[i].v)
    if (changed) updateZoneWithHistory({ ...selectedZone.value, vertices: dragVertices.value })
  }
  dragState = null
  dragVertices.value = null
  lastZoneDragEnd = Date.now()
}

// Клик по середине стороны — новая вершина там
function insertZoneVertex(afterIdx) {
  const z = selectedZone.value
  if (!z) return
  const a = z.vertices[afterIdx]
  const b = z.vertices[(afterIdx + 1) % z.vertices.length]
  const vertices = [...z.vertices]
  vertices.splice(afterIdx + 1, 0, { u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 })
  updateZoneWithHistory({ ...z, vertices })
  lastZoneDragEnd = Date.now()
}

onBeforeUnmount(() => window.removeEventListener('pointermove', onZoneDragMove))

// --- Данные для отрисовки ---
const zoneShapes = computed(() => {
  if (!showZones.value || !map.value) return []
  return (map.value.zones || []).map((z) => {
    const verts = z.id === selectedZoneId.value && dragVertices.value ? dragVertices.value : z.vertices
    const poly = verts.map((p) => ({ x: p.u, y: p.v }))
    const meta = zoneTypeMeta(z.type)
    const xs = poly.map((p) => p.x)
    const ys = poly.map((p) => p.y)
    const span = poly.length ? Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) : 0
    return {
      id: z.id,
      type: z.type,
      color: meta.color,
      label: z.name || meta.label,
      points: pointsAttr(poly),
      center: poly.length >= 3 ? centroid(poly) : poly[0] || { x: 0, y: 0 },
      selected: z.id === selectedZoneId.value,
      arrow: (z.type === 'DIRECTED' || z.type === 'BIDIRECTED')
        ? { deg: worldAngleToSvgDeg(z.direction), half: Math.max(6, span * 0.3), both: z.type === 'BIDIRECTED' }
        : null,
      dashed: z.type === 'RELEASE' || z.type === 'COORDINATED_REPLANNING',
      hatched: z.type === 'BLOCKED',
    }
  })
})

const selectedZoneHandles = computed(() => {
  const z = selectedZone.value
  if (!z || zoneDraft.value || !showZones.value) return null
  const verts = dragVertices.value || z.vertices
  return {
    color: zoneTypeMeta(z.type).color,
    vertices: verts,
    midpoints: verts.map((p, i) => {
      const q = verts[(i + 1) % verts.length]
      return { u: (p.u + q.u) / 2, v: (p.v + q.v) / 2 }
    }),
    center: centroid(verts.map((p) => ({ x: p.u, y: p.v }))),
  }
})

const draftShape = computed(() => {
  const d = zoneDraft.value
  if (!d) return null
  const color = zoneTypeMeta(nextZoneType.value).color
  const cur = cursorLayout.value
  if (d.kind === 'rect') {
    const a = d.points[0]
    const b = cur || a
    return { color, rect: { x: Math.min(a.u, b.u), y: Math.min(a.v, b.v), w: Math.abs(a.u - b.u), h: Math.abs(a.v - b.v) }, points: d.points }
  }
  const pts = [...d.points, ...(cur ? [cur] : [])]
  return { color, polyline: pts.map((p) => `${p.u},${p.v}`).join(' '), points: d.points }
})

const corridorShapes = computed(() => {
  if (!showCorridors.value || !map.value) return []
  const res = map.value.meta.resolution
  const out = []
  for (const e of map.value.edges) {
    const c = e.corridor
    if (!c) continue
    const a = layouts.nodes[e.from]
    const b = layouts.nodes[e.to]
    if (!a || !b) continue
    const poly = corridorPolygonPx(a, b, (c.leftWidth || 0) / res, (c.rightWidth || 0) / res)
    if (poly.length) out.push({ id: e.id, points: pointsAttr(poly), selected: selectedEdges.value.includes(e.id) })
  }
  return out
})

const nodeHints = computed(() => {
  if (!map.value || (!showNodeHints.value && !selectedWaypoint.value)) return []
  const res = map.value.meta.resolution
  const out = []
  for (const w of map.value.waypoints) {
    if (!showNodeHints.value && w!==selectedWaypoint.value) continue
    const p = layouts.nodes[w.id]
    if (!p) continue
    const d = w.allowedDeviationXY
    const hasTheta = Number.isFinite(w.theta)
    if (!d && !hasTheta) continue
    out.push({
      id: w.id,
      x: p.x,
      y: p.y,
      ellipse: d ? { rx: Math.max(0, d.a || 0) / res, ry: Math.max(0, d.b || 0) / res, deg: worldAngleToSvgDeg(d.theta) } : null,
      headingDeg: hasTheta ? worldAngleToSvgDeg(w.theta) : null,
      selected: selectedNodes.value.includes(w.id),
    })
  }
  return out
})

const zoneToolHint = computed(() => {
  if (tool.value !== 'zone' && tool.value !== 'zone-rect') return ''
  const d = zoneDraft.value
  if (tool.value === 'zone-rect') return d ? 'click the opposite corner' : 'click the first corner'
  if (!d) return 'click the first corner'
  return d.points.length < 3
    ? `${d.points.length} corner(s) — keep clicking`
    : `${d.points.length} corners — click the first corner, double-click or Enter to finish`
})

// Tool state is local to this workspace. The saved document contains only map data.
const browserOpen = ref(false)
const compactRail = ref(false)
const inspectorHidden = ref(false)
const checking = ref(false)
const saving = ref(false)
const roadSpeed = ref(1)
const autoRound = ref(true)
const roadSpacing = computed({
  get: () => Number((1 / nodesPerM.value).toFixed(4)),
  set: value => { if (value >= 0.05 && value <= 100) nodesPerM.value = 1 / value },
})
const arrayOptions = reactive({ rows: 2, columns: 4, dx: 2, dy: 2, links: 'rows' })
const pointer = ref(null)
const ruler = ref([])
const pickingStation = ref(null)
const rotation = ref(90)
const { wheel, startPan, movePan, stopZoom } = useEditorCamera(graph, zoomLevel, clientToLayout)
const routeCheck = useRouteCheck(map, tool)
const roads = useRoadTools({ map, tool, pointer, zoom: zoomLevel, snapUV, pathTarget, nodeTangent,
  roadStepPx, reserveNodeIds, applyEdit, commitPath, pushHistory, clientToLayout, startPan, movePan })
function fitRoute() {
  const points = routeCheck.markers.map(m => m.node)
  for (const r of routeCheck.result?.roads || routeCheck.result?.accessible || []) points.push(r.a,r.b)
  if (!graph.value || !points.length) return
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const p of points) {
    left = Math.min(left,p.u)
    right = Math.max(right,p.u)
    top = Math.min(top,p.v)
    bottom = Math.max(bottom,p.v)
  }
  const pad = Math.max(12,(right-left)*.13,(bottom-top)*.13)
  stopZoom()
  graph.value.setViewBox({ left:left-pad, right:right+pad, top:top-pad, bottom:bottom+pad })
}
async function showRoute(from, to) {
  choose('route')
  await nextTick()
  routeCheck.pick(from,0)
  routeCheck.pick(to,1)
  fitRoute()
}
const issues = computed(() => map.value ? inspectMap(map.value) : [])
const errorCount = computed(() => issues.value.filter(item => item.error).length)
const inspectionVisible = computed(() => checking.value || (!inspectorHidden.value && (
  tool.value !== 'select' || selectedNodes.value.length || selectedEdges.value.length || selectedZone.value
)))
function clearSelection() {
  selectedNodes.value = []
  selectedEdges.value = []
  selectedZoneId.value = null
}
function resetTools() {
  context.value = null
  edit.cancel()
  station.cancel()
  stopZoom()
  clearSelection()
  tool.value = 'select'
  routeCheck.clear()
  roads.reset()
  pickingStation.value = null
  pendingEdgeStart.value = pendingCalibrationStart.value = null
  pathDraft.value = pathCursor.value = zoneDraft.value = pointer.value = null
  checking.value = browserOpen.value = false
  ruler.value = []
  clipboardItems.value = { waypoints: [], stations: [], edges: [] }
  history.value = []
  historyIdx.value = -1
}
function choose(next) {
  context.value = null
  edit.cancel()
  station.cancel()
  checking.value = browserOpen.value = inspectorHidden.value = false
  pickingStation.value = null
  if (tool.value !== next) clearSelection()
  tool.value = next
}
function inspect() {
  choose('select')
  checking.value = true
}
function locate(issue) {
  checking.value = false
  if (issue.kind === 'zone') selectZone(issue.id)
  else if (issue.kind === 'edge') selectEdge(issue.id)
  else selectNode(issue.id)
}
watch(tool, (next, prev) => {
  pendingEdgeStart.value = pendingCalibrationStart.value = null
  ruler.value = []
  inspectorHidden.value = checking.value = false
  if (next !== 'select') pickingStation.value = null
  if (!(isPathTool(next) && isPathTool(prev))) pathCursor.value = null
})
watch([selectedNodes, selectedEdges, selectedZoneId], () => {
  if (selectedNodes.value.length || selectedEdges.value.length || selectedZoneId.value) inspectorHidden.value = false
})
function applyEdit(patch) {
  store.update(map.value.id, patch)
  syncFromStore()
  pushHistory()
}
function tryEdit(callback) {
  try { callback() } catch (e) { msg.warning(e.message) }
}
function transform(operation) {
  applyEdit(transformPoints(map.value, selectedNodes.value, operation, rotation.value))
}
function pickApproach(id) {
  const station = map.value.stations.find(s => s.id === pickingStation.value)
  if (!station || id === station.id || !map.value.waypoints.some(p => p.id === id)) {
    msg.info('Choose a road point')
    return
  }
  const interactionNodeIds = [...new Set([...station.interactionNodeIds, id])]
  applyEdit({ stations: map.value.stations.map(s => s === station ? { ...s, interactionNodeIds } : s) })
  pickingStation.value = null
  nextTick(() => { selectedNodes.value = [station.id]; selectedEdges.value = [] })
}
const approachLines = computed(() => {
  const s = selectedStation.value
  return s ? s.interactionNodeIds.map(id => layouts.nodes[id]).filter(Boolean) : []
})
function setPosition(axis, value) {
  if (value === '' || !Number.isFinite(+value)) return
  const p = selectedWaypoint.value || selectedStation.value
  const world = { ...selectedWorld.value, [axis]: +value }
  const pos = worldToPixel(map.value.meta, world.x, world.y, map.value.height)
  const key = selectedWaypoint.value ? 'waypoints' : 'stations'
  applyEdit({ [key]: map.value[key].map(n => n === p ? { ...p, ...pos } : n) })
}
const chosenEdges = computed(() => {
  if (!selectedEdges.value.length && selectedNodes.value.length < 2) return []
  const ids = new Set(selectedEdges.value)
  const points = new Set(selectedNodes.value)
  return map.value.edges.filter(e => ids.has(e.id) || (points.has(e.from) && points.has(e.to)))
})
const edit = usePrecisionEdits({ map, tool, selectedNodes, selectedEdges, chosenEdges, reserveNodeIds, applyEdit, clearSelection })
const station = useStationEditor({map,tool,selectedNodes,choose,applyEdit,reserveNodeIds,newStationId})
const linkedStations = computed(()=>selectedWaypoint.value
  ? map.value.stations.filter(s=>s.interactionNodeIds.includes(selectedWaypoint.value.id)) : [])
const directStation = computed(()=>selectedStation.value && map.value.edges.some(e=>
  e.from===selectedStation.value.id || e.to===selectedStation.value.id))
function pickType(t) {
  nextStationKind.value=t.kind
  if (t.type!==t.kind) station.begin(t.type)
}
const context = ref(null)
const pointTools = ['move','copy','mirror']
const roadTools = ['offset','branches','extend','trim']
function openContext({ event, node, edge }) {
  event.preventDefault()
  event.stopPropagation()
  if (tool.value!=='select' || pickingStation.value) return
  if (node && !selectedNodes.value.includes(node)) {
    clearSelection()
    selectedNodes.value = [node]
  } else if (edge && !selectedEdges.value.includes(edge) && !chosenEdges.value.some(e=>e.id===edge)) {
    clearSelection()
    selectedEdges.value = [edge]
  }
  const items = []
  const divider = () => items.push({ type:'divider', key:'divider'+items.length })
  const add = (label,run) => items.push({ label, key:items.length, run })
  if (node || edge) {
    inspectorHidden.value = checking.value = false
    add('Edit properties', () => edit.cancel())
    if (selectedEdge.value) add('Select section',selectSection)
    divider()
    for (const key of pointTools) add(editLabels[key],()=>edit.begin(key))
    if (chosenEdges.value.length) {
      divider()
      for (const key of roadTools) add(editLabels[key],()=>edit.begin(key))
      if (selectedEdge.value) add('Split road',splitSelected)
      add('Reverse direction',()=>directions('reverse'))
      add('Make two-way',()=>directions('both'))
    }
    divider()
    add('Delete selection',deleteSelected)
  } else {
    add('Draw road',()=>choose('road'))
    add('Intersection',()=>choose('junction'))
    add('Route Check',()=>choose('route'))
    add('Box select',startBoxSelect)
    add('Fit to map',fitToMap)
  }
  const box = mainRef.value.getBoundingClientRect()
  const height = Math.min(box.height-12,items.reduce((h,item)=>h+(item.type==='divider'?10:29),12))
  context.value = { x:event.clientX, y:Math.min(event.clientY,box.bottom-height-6), items, height }
}
function selectContext(key) {
  const item = context.value?.items[key]
  context.value = null
  item?.run()
}
function selectSection() {
  if (selectedEdge.value) selectedEdges.value = sectionIds(map.value,selectedEdge.value)
}
const commonSpeed = computed(() => {
  const values = new Set(chosenEdges.value.map(e => e.maxSpeed))
  return values.size === 1 ? [...values][0] : ''
})
function setGroupSpeed(speed) {
  if (!(speed > 0) || !Number.isFinite(speed)) return
  const chosen = new Set(chosenEdges.value)
  applyEdit({ edges: map.value.edges.map(e => chosen.has(e) ? { ...e, maxSpeed: speed } : e) })
}
function filterDirection(axis) {
  const ids = chosenEdges.value.filter(e => {
    const a = layouts.nodes[e.from], b = layouts.nodes[e.to]
    if (!a || !b) return false
    const dx = b.x - a.x, dy = b.y - a.y
    return (Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? '→' : '←') : (dy >= 0 ? '↓' : '↑')) === axis
  }).map(e => e.id)
  if (!ids.length) return msg.info('No roads in this direction')
  selectedNodes.value = []
  selectedEdges.value = ids
}
function directions(mode) {
  const ids = selectedEdges.value.length ? selectedEdges.value : chosenEdges.value.map(e => e.id)
  tryEdit(() => {
    const edges = changeDirection(map.value.edges, ids, mode)
    if (edges.length < map.value.edges.length && !confirm('Remove ' + (map.value.edges.length - edges.length) + ' reverse roads? Check the arrows before saving.')) return
    applyEdit({ edges })
    const kept = new Set(edges.map(e => e.id))
    selectedEdges.value = selectedEdges.value.filter(id => kept.has(id))
  })
}
function splitSelected() {
  const edge = selectedEdge.value
  const a = layouts.nodes[edge.from], b = layouts.nodes[edge.to]
  const id = newNodeId()
  const point = { id, name: id, u: (a.x + b.x) / 2, v: (a.y + b.y) / 2 }
  tryEdit(() => {
    applyEdit(splitRoad(map.value, edge, point))
    nextTick(() => selectNode(id))
  })
}
function mergeSelected() {
  tryEdit(() => {
    applyEdit(mergeRoad(map.value, selectedWaypoint.value))
    clearSelection()
  })
}
const arrayPreview = computed(() => tool.value === 'array' && pointer.value
  ? pointArray(snapUV(pointer.value.x, pointer.value.y), arrayOptions, map.value.meta.resolution) : null)
function placeArray(origin) {
  const data = pointArray(origin, arrayOptions, map.value.meta.resolution)
  if (!data) return msg.error('Use 1–50 rows and columns, up to 500 points, and positive spacing.')
  const current = map.value
  const taken = new Set([...current.waypoints, ...current.stations].map(p => [p.u, p.v].map(n => n.toFixed(5)).join(',')))
  if (data.points.some(p => taken.has([p.u, p.v].map(n => n.toFixed(5)).join(',')))) return msg.error('The array overlaps an existing point.')
  if (data.points.some(p => p.u < 0 || p.u > current.width || p.v < 0 || p.v > current.height)) return msg.error('The array extends outside the map.')
  const ids = reserveNodeIds(data.points.length)
  const added = data.points.map((p, i) => ({ ...p, id: ids[i], name: ids[i] }))
  const edges = data.pairs.flatMap(([i, j]) => doubleWay.value
    ? [makeEdge(ids[i], ids[j]), makeEdge(ids[j], ids[i])] : [makeEdge(ids[i], ids[j])])
  const used = new Set(current.edges.map(e => e.id))
  for (const e of edges) e.id = reserveEdgeId(e.from, e.to, used)
  applyEdit({ waypoints: [...current.waypoints, ...added], edges: [...current.edges, ...edges] })
  choose('select')
  nextTick(() => { selectedNodes.value = ids })
}
function measure(pos) {
  const n = nearestNode(pos.x, pos.y, NODE_SNAP_PX / zoomLevel.value)
  const p = n || pos
  ruler.value = ruler.value.length === 1 ? [ruler.value[0], p] : [p]
}
const measurement = computed(() => {
  const [a, b = pointer.value] = ruler.value
  if (!a || !b || !map.value) return null
  const dx = b.x - a.x, dy = a.y - b.y
  return { a, b, length: Math.hypot(dx, dy) * map.value.meta.resolution, angle: radToDeg(Math.atan2(dy, dx)) }
})
const junctions = computed(() => {
  if (!joinCrossings.value || !pathPreview.value?.dots.length) return []
  const dots = pathPreview.value.dots
  const start = pathPreview.value.start
  const points = []
  const xs = dots.map(p => p.x), ys = dots.map(p => p.y)
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  for (const e of map.value.edges) {
    const a = layouts.nodes[e.from], b = layouts.nodes[e.to]
    if (!a || !b || e.from === start.nodeId || e.to === start.nodeId) continue
    if (Math.max(a.x,b.x) < minX || Math.min(a.x,b.x) > maxX ||
        Math.max(a.y,b.y) < minY || Math.min(a.y,b.y) > maxY) continue
    for (let i = 1; i < dots.length; i++) {
      const p = crossing(dots[i - 1], dots[i], a, b)
      if (p && !points.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 1e-5)) points.push(p)
    }
  }
  return points
})
const cornerPreview = computed(() => {
  if (!cornerInfo.value || tool.value !== 'select' || !(filletRadius.value > 0)) return ''
  const w = selectedWaypoint.value
  if (selectedTurn.value) return adjustedTurn.value ? pointsAttr(adjustedTurn.value) : ''
  const { legs } = cornerInfo.value
  const end = leg => layouts.nodes[leg.items.at(-1).id]
  const f = filletCorner(end(legs[0]), { x: w.u, y: w.v }, end(legs[1]), filletRadius.value / map.value.meta.resolution)
  return f.arc ? pointsAttr(arcSample(f.arc)) : ''
})
const hint = computed(() => {
  if (station.mode) return station.editing ? 'Review station changes · Enter to apply · Esc to cancel' : 'Click the first center · Enter to apply · Esc to cancel'
  if (edit.mode) return 'Blue · proposed geometry   Orange · previous geometry   Enter to apply · Esc to cancel'
  if (exact.value) return '0° points right · 90° points up · Enter to apply · Esc to cancel'
  if (pickingStation.value) return 'Click an approach point · Esc to cancel'
  if (tool.value === 'route') return 'Route Check · click A and B · Esc to exit'
  if (tool.value === 'junction') return 'Choose the center · Enter to apply · Esc to cancel'
  if (tool.value === 'smooth') return roads.end && roads.curve.type === 'curve'
    ? 'Drag handles to adjust tangents and bend · Enter to apply · Esc to cancel'
    : 'Drag or pick two ends · Enter to apply · Esc to cancel'
  if (checking.value) return 'Choose an issue to locate it on the map'
  if (pathToolHint.value) return pathToolHint.value
  if (zoneToolHint.value) return zoneToolHint.value
  if (pendingEdgeStart.value) return 'From ' + pendingEdgeStart.value + ' · choose the endpoint'
  return ({
    select: 'Select an element · M box select · drag to pan',
    measure: 'Click two points to measure · Esc to clear',
    array: 'Click the upper-left point to place the array',
    node: 'Click to place a point', station: 'Click to place a station',
    edge: 'Click two existing points', calibrate: 'Click two points with a known distance',
    'set-origin': 'Click the new world origin', background: 'Choose a background operation',
    'batch-points': 'Click to place points', 'batch-lines': 'Click to extend the line',
  })[tool.value]
})
</script>

<template>
  <div v-if="!map" class="grid place-items-center py-20 text-(--ui-muted)">Loading map…</div>
  <div v-else class="editor-root">
    <header class="studio-top">
      <select aria-label="Map" :value="map.id" :disabled="saving" @change="switchMap($event.target.value)">
        <option v-for="item in allMapsOptions" :key="item.value" :value="item.value">{{ item.label }}</option>
      </select>
      <span class="studio-version" :class="{ dirty: map.dirty }" :title="map.dirty ? 'Unsaved changes' : 'Saved version'">v{{ map.version }}{{ map.dirty ? ' •' : '' }}</span>
      <i />
      <button title="Undo (Ctrl+Z)" :disabled="historyIdx <= 0" @click="undo">
        <svg viewBox="0 0 24 24"><path d="M9 5l-6 6 6 6M4 11h10q6 0 6 7"/></svg>Undo
      </button>
      <button title="Redo (Ctrl+Y)" :disabled="historyIdx >= history.length-1" @click="redo">
        <svg viewBox="0 0 24 24"><path d="M15 5l6 6-6 6M20 11H10q-6 0-6 7"/></svg>Redo
      </button>
      <i />
      <button title="Select points in a rectangle (M)" @click="startBoxSelect">
        <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" stroke-dasharray="4 3"/></svg>Box select
      </button>
      <NDropdown trigger="click" :options="editMenu" @select="onEditMenu"><button>Edit <small>▾</small></button></NDropdown>
      <NDropdown trigger="click" :options="viewMenu" @select="onViewMenu"><button>Layers <small>▾</small></button></NDropdown>
      <button title="Toggle SLAM background" aria-label="Toggle SLAM background" :aria-pressed="showBackground" @click="showBackground = !showBackground">
        <svg viewBox="0 0 24 24"><path d="M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5"/></svg>
      </button>
      <div class="grow" />
      <button title="Keyboard shortcuts (?)" @click="showHelp = true">?</button>
      <NDropdown trigger="click" :options="fileMenu" @select="onFileMenu"><button>Import / Export <small>▾</small></button></NDropdown>
      <i />
      <button :aria-pressed="checking" @click="inspect"><svg viewBox="0 0 24 24"><path d="M3 12l6 6L21 5"/></svg>Validate</button>
      <button :disabled="saving" @click="startCopy">Save As</button>
      <button class="studio-save" :disabled="saving" @click="reviewSave">{{ saving ? 'Saving…' : 'Save' }}</button>
    </header>

    <p v-if="draftStatus?.error" role="alert" class="px-3 py-1 text-xs text-amber-600">
      {{ draftStatus.error }} <button class="underline" @click="downloadMap(map)">Export COMPASS JSON</button>
    </p>
    <div class="studio-workspace">
      <ToolRail :tool="tool" :browser="browserOpen" :collapsed="compactRail"
        @choose="choose" @collapse="compactRail = !compactRail" @browse="browserOpen = !browserOpen" />
      <aside v-if="browserOpen" class="studio-browser">
        <div class="border-b border-slate-100 dark:border-slate-800 p-3">
          <input
            v-model="search"
            type="search"
            placeholder="Search elements…"
            class="w-full rounded border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-sm outline-none focus:border-(--ui-primary)"
          />
        </div>
        <div class="flex-1 overflow-y-auto p-3 text-sm">
          <div class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Nodes ({{ filteredWaypoints.length }})
          </div>
          <div class="mb-4 flex flex-col gap-0.5">
            <button
              v-for="w in filteredWaypoints"
              :key="w.id"
              :class="[
                'flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition',
                selectedNodes[0] === w.id ? 'bg-brand-50 dark:bg-brand-900/50 text-brand-900 dark:text-brand-100' : 'hover:bg-slate-50 dark:hover:bg-slate-800',
              ]"
              @click="selectNode(w.id)"
            >
              <span class="grid h-3 w-3 place-items-center rounded-full border border-slate-400 dark:border-slate-500"></span>
              <div class="flex flex-1 flex-col overflow-hidden">
                <span class="truncate font-medium">{{ w.name || w.id }}</span>
                <span class="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">{{ w.id }}</span>
              </div>
            </button>
          </div>

          <div class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Stations ({{ filteredStations.length }})
          </div>
          <div class="mb-4 flex flex-col gap-0.5">
            <button
              v-for="s in filteredStations"
              :key="s.id"
              :class="[
                'flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition',
                selectedNodes[0] === s.id ? 'bg-brand-50 dark:bg-brand-900/50 text-brand-900 dark:text-brand-100' : 'hover:bg-slate-50 dark:hover:bg-slate-800',
              ]"
              @click="selectNode(s.id)"
            >
              <span class="h-3 w-3 rounded-sm" :style="`background: ${stationMeta(s).color}`"></span>
              <div class="flex flex-1 flex-col overflow-hidden">
                <span class="truncate font-medium">{{ s.name || s.id }}</span>
                <span class="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">{{ stationMeta(s).label }} · {{ s.id }}</span>
              </div>
            </button>
          </div>

          <div class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Zones ({{ filteredZones.length }})
          </div>
          <div class="mb-4 flex flex-col gap-0.5">
            <button
              v-for="z in filteredZones"
              :key="z.id"
              :class="[
                'flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition',
                selectedZoneId === z.id ? 'bg-brand-50 dark:bg-brand-900/50 text-brand-900 dark:text-brand-100' : 'hover:bg-slate-50 dark:hover:bg-slate-800',
              ]"
              @click="selectZone(z.id)"
            >
              <span class="h-3 w-3 rounded-sm opacity-80" :style="`background: ${zoneTypeMeta(z.type).color}`"></span>
              <div class="flex flex-1 flex-col overflow-hidden">
                <span class="truncate font-medium">{{ z.name || zoneTypeMeta(z.type).label }}</span>
                <span class="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">{{ zoneTypeMeta(z.type).label }} · {{ z.id }}</span>
              </div>
            </button>
          </div>

          <div class="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Edges ({{ filteredEdges.length }})
          </div>
          <div class="flex flex-col gap-0.5">
            <button
              v-for="e in filteredEdges"
              :key="e.id"
              :class="[
                'flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition',
                selectedEdges[0] === e.id ? 'bg-brand-50 dark:bg-brand-900/50 text-brand-900 dark:text-brand-100' : 'hover:bg-slate-50 dark:hover:bg-slate-800',
              ]"
              @click="selectEdge(e.id)"
            >
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" class="text-slate-500 dark:text-slate-400"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
              <span class="truncate font-mono text-[10px]">{{ e.from }} → {{ e.to }}</span>
            </button>
          </div>
        </div>
        <div class="border-t border-slate-100 dark:border-slate-800 px-3 py-2 text-[10px] text-slate-500 dark:text-slate-400">
          {{ (map.waypoints.length + (map.stations || []).length + map.edges.length + (map.zones || []).length) }} items
        </div>
      </aside>

      <!-- CENTER GRAPH -->
      <main ref="mainRef" tabindex="-1" class="relative min-w-0 flex-1 overflow-hidden bg-(--ui-canvas)" @mousemove="onGraphMouseMove"
        @pointerdown.capture="roads.down" @pointermove.capture="roads.move" @pointerup.capture="roads.up"
        @pointercancel="roads.reset" @wheel.capture="wheel" @auxclick.prevent>
        <button class="studio-reopen" v-if="inspectorHidden" @click="inspectorHidden=false">Properties ‹</button>
        <v-network-graph
          ref="graph"
          :class="{ 'route-active': tool==='route' && routeCheck.result }"
          :nodes="nodes"
          :edges="edges"
          v-model:layouts="layouts"
          v-model:selected-nodes="selectedNodes"
          v-model:selected-edges="selectedEdges"
          v-model:zoom-level="zoomLevel"
          :configs="dynamicConfig"
          :event-handlers="eventHandlers"
          :layers="{ map: 'base', zones: 'base', handles: 'nodes' }"
          class="absolute inset-0"
        >
          <template #map v-if="backgroundImage && showBackground">
            <image
              :href="backgroundImage.href"
              :x="backgroundImage.x"
              :y="backgroundImage.y"
              :width="backgroundImage.width"
              :height="backgroundImage.height"
              opacity="0.55"
              pointer-events="none"
              :style="isDark ? 'filter: invert(1) hue-rotate(180deg)' : null"
            />
          </template>

          <!-- Зоны, коридоры рёбер, допуски узлов — под графом, клики не перехватывают.
               Выбор зоны — hit-test в onViewClick. Размеры подписей/стрелок делим на zoomLevel,
               чтобы на экране они были постоянными (scale из слота при scalingObjects=false — не зум). -->
          <template #zones>
            <g pointer-events="none">
              <defs>
                <pattern id="zone-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1="0" y1="0" x2="0" y2="8" stroke="#dc2626" stroke-width="2" stroke-opacity="0.35" />
                </pattern>
              </defs>

              <polygon
                v-for="c in corridorShapes" :key="'c-' + c.id"
                :points="c.points"
                fill="#a855f7" :fill-opacity="c.selected ? 0.22 : 0.1"
                stroke="#a855f7" :stroke-opacity="0.6" :stroke-width="1 / zoomLevel" :stroke-dasharray="`${4 / zoomLevel} ${3 / zoomLevel}`"
              />

              <g v-for="z in zoneShapes" :key="'z-' + z.id">
                <polygon
                  :points="z.points"
                  :fill="z.hatched ? 'url(#zone-hatch)' : z.color"
                  :fill-opacity="z.hatched ? 1 : (z.selected ? 0.28 : 0.16)"
                  :stroke="z.color"
                  :stroke-width="(z.selected ? 2.5 : 1.5) / zoomLevel"
                  :stroke-dasharray="z.dashed ? `${6 / zoomLevel} ${4 / zoomLevel}` : null"
                  stroke-linejoin="round"
                />
                <g v-if="z.arrow" :transform="`translate(${z.center.x} ${z.center.y}) rotate(${z.arrow.deg})`" :fill="z.color" :stroke="z.color">
                  <line :x1="-z.arrow.half" y1="0" :x2="z.arrow.half" y2="0" :stroke-width="3 / zoomLevel" />
                  <path :d="`M ${z.arrow.half + 8 / zoomLevel} 0 L ${z.arrow.half - 4 / zoomLevel} ${-6 / zoomLevel} L ${z.arrow.half - 4 / zoomLevel} ${6 / zoomLevel} Z`" stroke="none" />
                  <path v-if="z.arrow.both" :d="`M ${-z.arrow.half - 8 / zoomLevel} 0 L ${-z.arrow.half + 4 / zoomLevel} ${-6 / zoomLevel} L ${-z.arrow.half + 4 / zoomLevel} ${6 / zoomLevel} Z`" stroke="none" />
                </g>
                <text
                  v-if="showLabels"
                  :x="z.center.x" :y="z.center.y + (z.arrow ? 14 / zoomLevel : 0) - (z.selected ? 20 / zoomLevel : 0)"
                  text-anchor="middle" dominant-baseline="middle"
                  :font-size="11 / zoomLevel" font-weight="600" font-family="system-ui, sans-serif"
                  fill="var(--ui-text)" stroke="var(--ui-canvas)" :stroke-width="3 / zoomLevel" paint-order="stroke"
                >{{ z.label }}</text>
              </g>

              <g v-for="h in nodeHints" :key="'h-' + h.id" :transform="`translate(${h.x} ${h.y})`">
                <ellipse
                  v-if="h.ellipse"
                  :rx="h.ellipse.rx" :ry="h.ellipse.ry" :transform="`rotate(${h.ellipse.deg})`"
                  fill="#f97316" :fill-opacity="h.selected ? 0.12 : 0.05"
                  stroke="#f97316" :stroke-opacity="h.selected ? 0.9 : 0.5"
                  :stroke-width="1 / zoomLevel" :stroke-dasharray="`${3 / zoomLevel} ${2 / zoomLevel}`"
                />
                <g v-if="h.headingDeg !== null" :transform="`rotate(${h.headingDeg}) scale(${1 / zoomLevel})`" fill="var(--ui-text)" stroke="var(--ui-text)">
                  <line x1="0" y1="0" x2="18" y2="0" stroke-width="2" />
                  <path d="M 24 0 L 16 -4.5 L 16 4.5 Z" stroke="none" />
                </g>
              </g>

              <!-- Черновик зоны -->
              <g v-if="draftShape">
                <rect
                  v-if="draftShape.rect"
                  :x="draftShape.rect.x" :y="draftShape.rect.y" :width="draftShape.rect.w" :height="draftShape.rect.h"
                  :fill="draftShape.color" fill-opacity="0.15" :stroke="draftShape.color" :stroke-width="1.5 / zoomLevel"
                  :stroke-dasharray="`${5 / zoomLevel} ${3 / zoomLevel}`"
                />
                <polyline
                  v-else
                  :points="draftShape.polyline"
                  :fill="draftShape.color" fill-opacity="0.12" :stroke="draftShape.color" :stroke-width="1.5 / zoomLevel"
                  :stroke-dasharray="`${5 / zoomLevel} ${3 / zoomLevel}`"
                />
                <circle
                  v-for="(p, i) in draftShape.points" :key="'dp' + i"
                  :cx="p.u" :cy="p.v" :r="(i === 0 ? 6 : 4) / zoomLevel"
                  :fill="i === 0 ? '#ffffff' : draftShape.color" :stroke="draftShape.color" :stroke-width="2 / zoomLevel"
                />
              </g>

              <g v-if="arrayPreview">
                <line v-for="([a, b], i) in arrayPreview.pairs" :key="'row'+i"
                  :x1="arrayPreview.points[a].u" :y1="arrayPreview.points[a].v"
                  :x2="arrayPreview.points[b].u" :y2="arrayPreview.points[b].v"
                  stroke="var(--ui-primary)" :stroke-width="1.5 / zoomLevel" />
                <circle v-for="(p,i) in arrayPreview.points" :key="'point'+i" :cx="p.u" :cy="p.v"
                  :r="4 / zoomLevel" fill="var(--ui-primary)" />
              </g>
              <StationGeometry :stations="map.stations" :resolution="map.meta.resolution" :unit="1/zoomLevel"/>
              <line v-for="(p,i) in approachLines" :key="'access'+i"
                :x1="selectedStation.u" :y1="selectedStation.v" :x2="p.x" :y2="p.y"
                :stroke-width="2 / zoomLevel" stroke="#e9a23b" :stroke-dasharray="5 / zoomLevel" />
              <g v-if="measurement" stroke="#e69a35" :stroke-width="2 / zoomLevel">
                <line :x1="measurement.a.x" :y1="measurement.a.y" :x2="measurement.b.x" :y2="measurement.b.y"/>
                <circle v-for="(p,i) in [measurement.a,measurement.b]" :key="i" :cx="p.x" :cy="p.y" :r="3 / zoomLevel" fill="var(--ui-surface)"/>
                <text :x="(measurement.a.x+measurement.b.x)/2" :y="(measurement.a.y+measurement.b.y)/2 - 9/zoomLevel"
                  text-anchor="middle" :font-size="13 / zoomLevel" stroke="var(--ui-surface)" fill="var(--ui-text)" paint-order="stroke">{{ measurement.length.toFixed(2) }} m</text>
              </g>
              <line v-if="pendingCalibrationStart && pointer" :x1="pendingCalibrationStart.u" :y1="pendingCalibrationStart.v"
                :x2="pointer.x" :y2="pointer.y" stroke="#e69a35" :stroke-width="2 / zoomLevel"/>
              <polyline v-if="cornerPreview" :points="cornerPreview" fill="none" stroke="#e69a35" :stroke-width="3 / zoomLevel"/>
              <g v-if="pathPreview && tool==='road'" stroke="var(--ui-primary)" opacity=".55" :stroke-width="1/zoomLevel" :stroke-dasharray="4/zoomLevel">
                <line :x1="pathPreview.start.x" :x2="pathPreview.start.x" y1="0" :y2="map.height"/>
                <line :y1="pathPreview.start.y" :y2="pathPreview.start.y" x1="0" :x2="map.width"/>
              </g>
              <circle v-for="(p,i) of junctions" :key="'cross'+i" :cx="p.x" :cy="p.y" :r="8/zoomLevel"
                stroke="#e69a35" fill="none" :stroke-width="2/zoomLevel"/>
              <!-- Черновик дороги: участок до курсора и будущие вершины -->
              <g v-if="pathPreview">
                <polyline
                  v-if="pathPreview.polyline"
                  :points="pathPreview.polyline" fill="none" stroke="var(--ui-link)"
                  :stroke-width="2 / zoomLevel" stroke-linecap="round" stroke-linejoin="round"
                  :stroke-dasharray="pathPreview.pending ? `${5 / zoomLevel} ${4 / zoomLevel}` : null"
                  :stroke-opacity="pathPreview.pending ? 0.6 : 0.9"
                />
                <circle
                  v-for="(p, i) in pathPreview.dots" :key="'pp' + i"
                  :cx="p.x" :cy="p.y" :r="3 / zoomLevel"
                  fill="var(--ui-link)" stroke="var(--ui-canvas)" :stroke-width="1 / zoomLevel"
                />
                <circle
                  :cx="pathPreview.start.x" :cy="pathPreview.start.y" :r="5 / zoomLevel"
                  fill="none" stroke="var(--ui-link)" :stroke-width="2 / zoomLevel"
                />
                <circle
                  v-if="pathPreview.anchor"
                  :cx="pathPreview.anchor.x" :cy="pathPreview.anchor.y" :r="5 / zoomLevel"
                  fill="none" stroke="var(--ui-link)" :stroke-width="2 / zoomLevel"
                />
              </g>
            </g>
          </template>

          <!-- Ручки выбранной зоны — поверх узлов. pointerdown.prevent гасит и pan графа. -->
          <template #handles>
            <g v-if="station.preview?.patch" class="station-preview" pointer-events="none">
              <StationGeometry :stations="station.preview.changed" :waypoints="station.preview.patch.waypoints || map.waypoints"
                :resolution="map.meta.resolution" :unit="1/zoomLevel" links preview/>
              <line v-for="([a,b],i) in station.preview.links" :key="i" :x1="a.u" :y1="a.v" :x2="b.u" :y2="b.v"
                stroke="var(--ui-primary)" :stroke-width="2/zoomLevel"/>
            </g>
            <StationGeometry v-if="edit.preview?.movedStations?.length" :stations="edit.preview.movedStations"
              :waypoints="edit.preview.patch.waypoints" :resolution="map.meta.resolution" :unit="1/zoomLevel" links preview/>
            <EditPreview v-if="edit.mode" :preview="edit.preview" :zoom="zoomLevel"/>
            <RoadDimension v-if="pathPreview?.end" :path="pathPreview" :zoom="zoomLevel" :bounds="graph?.getViewBox()"/>
            <RouteOverlay v-if="tool==='route'" :check="routeCheck" :zoom="zoomLevel"/>
            <RoadPreview v-if="tool==='smooth' || tool==='junction'" :roads="roads" :zoom="zoomLevel"/>
            <g v-if="selectedZoneHandles">
              <circle
                v-for="(p, i) in selectedZoneHandles.midpoints" :key="'m' + i"
                :cx="p.u" :cy="p.v" :r="4 / zoomLevel"
                :fill="selectedZoneHandles.color" fill-opacity="0.45" stroke="#ffffff" :stroke-width="1 / zoomLevel"
                style="cursor: copy"
                @pointerdown.stop.prevent="insertZoneVertex(i)" @mousedown.stop @click.stop
              >
                <title>Add a corner here</title>
              </circle>
              <circle
                v-for="(p, i) in selectedZoneHandles.vertices" :key="'v' + i"
                :cx="p.u" :cy="p.v" :r="6 / zoomLevel"
                fill="#ffffff" :stroke="selectedZoneHandles.color" :stroke-width="2 / zoomLevel"
                style="cursor: move"
                @pointerdown.stop.prevent="startZoneDrag($event, 'vertex', i)" @mousedown.stop @click.stop
              />
              <g
                :transform="`translate(${selectedZoneHandles.center.x} ${selectedZoneHandles.center.y}) scale(${1 / zoomLevel})`"
                style="cursor: move"
                @pointerdown.stop.prevent="startZoneDrag($event, 'move')" @mousedown.stop @click.stop
              >
                <title>Drag to move the zone</title>
                <circle r="10" fill="#ffffff" :stroke="selectedZoneHandles.color" stroke-width="2" />
                <path d="M0 -6 L0 6 M-6 0 L6 0" :stroke="selectedZoneHandles.color" stroke-width="2" />
              </g>
            </g>
          </template>

          <template #override-node="{ nodeId, config }">
            <StationSymbol v-if="nodes[nodeId]?.__kind === 'station'" :meta="nodes[nodeId].meta"
              :selected="selectedIds.has(nodeId)" :transform="'scale('+(1/zoomLevel)+')'"/>
            <!-- Waypoint (дефолтный кружок из config) -->
            <circle
              v-else
              cx="0" cy="0" :transform="approachIds.has(nodeId) ? 'scale('+(1/zoomLevel)+')' : null"
              :r="typeof config.radius === 'function' ? config.radius(nodes[nodeId]) : config.radius"
              :fill="typeof config.color === 'function' ? config.color(nodes[nodeId]) : config.color"
              :stroke="typeof config.strokeColor === 'function' ? config.strokeColor(nodes[nodeId]) : (config.strokeColor || '#ffffff')"
              :stroke-width="typeof config.strokeWidth === 'function' ? config.strokeWidth(nodes[nodeId]) : (config.strokeWidth || 0)"
            />
          </template>
        </v-network-graph>

        <!-- Метровая линейка X (сверху) -->
        <div class="pointer-events-none absolute left-0 top-0 h-5 w-full border-b border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 backdrop-blur-sm">
          <div
            v-for="(t, i) in xTicks"
            :key="'x' + i"
            class="absolute top-0 h-full text-[9px] font-mono text-slate-500 dark:text-slate-400"
            :style="{ left: t.px + 'px' }"
          >
            <div class="absolute top-0 h-2 w-px bg-slate-300 dark:bg-slate-600"></div>
            <div class="absolute left-1 top-1">{{ t.label }}</div>
          </div>
        </div>

        <!-- Метровая линейка Y (слева) -->
        <div class="pointer-events-none absolute left-0 top-0 h-full w-8 border-r border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 backdrop-blur-sm">
          <div
            v-for="(t, i) in yTicks"
            :key="'y' + i"
            class="absolute left-0 w-full text-[9px] font-mono text-slate-500 dark:text-slate-400"
            :style="{ top: t.py + 'px' }"
          >
            <div class="absolute right-0 top-0 h-px w-2 bg-slate-300 dark:bg-slate-600"></div>
            <div class="absolute left-0.5 -top-1.5">{{ t.label }}</div>
          </div>
        </div>

        <!-- Маркер мировой (0, 0): красный крест + ярлык "(0, 0)". Помогает
             понять, куда сдвинулся Origin относительно карты — все точки
             левее/ниже него получат отрицательные X/Y. -->
        <div
          v-if="originScreen.visible"
          class="pointer-events-none absolute z-10"
          :style="{ left: originScreen.px + 'px', top: originScreen.py + 'px' }"
        >
          <svg viewBox="-10 -10 20 20" width="20" height="20" style="transform: translate(-10px, -10px);">
            <line x1="-8" y1="0" x2="8" y2="0" stroke="#dc2626" stroke-width="1.5" />
            <line x1="0" y1="-8" x2="0" y2="8" stroke="#dc2626" stroke-width="1.5" />
            <circle cx="0" cy="0" r="2" fill="#dc2626" />
          </svg>
          <div class="absolute left-3 top-3 whitespace-nowrap rounded bg-red-600 px-1.5 py-0.5 text-[9px] font-mono text-white shadow">
            (0, 0)
          </div>
        </div>
        <!-- Zoom controls -->
        <div class="absolute right-3 top-3 flex flex-col overflow-hidden rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-sm">
          <button class="zoom-btn" @click="zoomIn" title="Zoom in">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
          </button>
          <button class="zoom-btn" @click="zoomOut" title="Zoom out">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"/></svg>
          </button>
          <button class="zoom-btn" @click="zoomOneToOne" title="Zoom 1:1">
            <span class="text-[9px] font-semibold">1:1</span>
          </button>
          <button class="zoom-btn" @click="fitToMap" title="Fit to map">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4"/></svg>
          </button>
        </div>
        <NDropdown v-if="context" trigger="manual" :show="true" :x="context.x" :y="context.y"
          placement="bottom-start" size="small" scrollable :style="{ maxHeight:context.height+'px' }"
          :options="context.items" @clickoutside="context=null" @select="selectContext"/>
      </main>

      <aside v-if="inspectionVisible" class="studio-inspector">
        <div class="studio-inspector-bar">
          <span>{{ checking ? 'Validation' : 'Properties' }}</span>
          <button title="Hide panel" @click="station.cancel(); edit.cancel(); checking = false; inspectorHidden = true">×</button>
        </div>
        <div class="studio-content" :key="station.mode || edit.mode || (checking ? 'checks' : tool)">
          <StationPanel v-if="station.mode" :draft="station"/>
          <PrecisionPanel v-else-if="edit.mode" :edit="edit"/>
          <NetworkCheck v-else-if="checking" :map="map" :issues="issues" @locate="locate" @route="showRoute"/>
          <RoutePanel v-else-if="tool==='route'" :check="routeCheck" @fit="fitRoute"/>
          <JunctionPanel v-else-if="tool==='junction'" :roads="roads" @apply="tryEdit(roads.apply)"/>
          <template v-else>
            <div v-if="['road','smooth','arc','edge','batch-lines','array'].includes(tool)" class="studio-form" :class="{ 'smooth-form': tool==='smooth' }">
              <template v-if="tool === 'array'">
                <h3>Point array</h3>
                <div class="studio-pair">
                  <label>Rows<input type="number" min="1" max="50" v-model.number="arrayOptions.rows"></label>
                  <label>Columns<input type="number" min="1" max="50" v-model.number="arrayOptions.columns"></label>
                  <label>Step X (m)<input type="number" min="0.05" step="0.25" v-model.number="arrayOptions.dx"></label>
                  <label>Step Y (m)<input type="number" min="0.05" step="0.25" v-model.number="arrayOptions.dy"></label>
                </div>
                <label>Connect points<select v-model="arrayOptions.links"><option value="none">None</option><option value="rows">Along rows</option><option value="columns">Along columns</option><option value="grid">Grid</option></select></label>
              </template>
              <template v-else>
                <h3>Draw road</h3>
                <div class="studio-pair road-modes">
                  <button v-for="mode of ['road','smooth','arc','edge','batch-lines']" :key="mode"
                    :aria-pressed="tool===mode" @click="choose(mode)">{{ {road:'Straight',smooth:'Smooth',arc:'Arc',edge:'Connect','batch-lines':'Polyline'}[mode] }}</button>
                </div>
              </template>
              <template v-if="tool !== 'array' || arrayOptions.links !== 'none'">
                <label>Direction<select v-model="doubleWay"><option :value="false">One-way →</option><option :value="true">Two-way ↔</option></select></label>
                <div :class="{ 'studio-pair': isPathTool(tool) || tool==='smooth' }">
                  <label>Max speed (m/s)<NInputNumber v-model:value="roadSpeed" size="small" :min="0.01" :step="0.1" :clearable="false" @blur="roadSpeed ||= 1" /></label>
                  <label v-if="isPathTool(tool) || tool==='smooth'">Point spacing (m)<NInputNumber v-model:value="roadSpacing" size="small" :min="0.05" :max="100" :step="0.25" /></label>
                </div>
              </template>
              <template v-if="isPathTool(tool) || tool==='smooth'">
                <label class="studio-check"><input type="checkbox" v-model="joinCrossings">Connect crossings</label>
                <template v-if="tool==='road'">
                  <label class="studio-check"><input type="checkbox" v-model="guides">Geometry snaps</label>
                  <button v-if="pathDraft" :aria-pressed="exact" @click="exact=!exact; $event.currentTarget.blur()">Exact length and angle</button>
                  <template v-if="exact">
                    <div class="studio-pair">
                      <label>Length (m)<input type="number" min="0.001" step="0.1" v-model.number="dimensions.length"></label>
                      <label>Angle (°)<input type="number" step="15" v-model.number="dimensions.angle"></label>
                    </div>
                    <p v-if="!numericEnd || !pathPreview?.dots.length" role="alert">Check length, angle, spacing and overlapping points.</p>
                    <div class="preview-actions">
                      <button :disabled="!pathPreview?.dots.length" @click="placeExact">Apply straight ↵</button>
                      <button @click="exact=false">Cancel</button>
                    </div>
                  </template>
                  <label v-else class="studio-check"><input type="checkbox" v-model="autoRound">Round corners</label>
                </template>
                <CurvePanel v-if="tool==='smooth'" :roads="roads" :resolution="map.meta.resolution" @apply="tryEdit(roads.apply)"/>
                <template v-else-if="tool==='arc' || (autoRound && !exact)">
                  <label>Turn radius (m)<NInputNumber v-model:value="turnRadius" size="small" :min="0.05" :step="0.25" placeholder="Free arc" :clearable="tool==='arc'" /></label>
                  <input aria-label="Adjust radius" type="range" min="0.05" :max="Math.max(10,turnRadius || 0)" step="0.05" v-model.number="turnRadius">
                  <details><summary>Advanced</summary>
                    <label>Points per turn<NInputNumber size="small" v-model:value="arcPoints" :min="3" :max="100" :precision="0" clearable placeholder="Automatic"/></label>
                  </details>
                </template>
                <div v-if="pathPreview" class="studio-readout">
                  <span>{{ pathPreview.lengthM.toFixed(2) }} m</span>
                  <span v-if="pathPreview.angle != null">{{ pathPreview.angle.toFixed(1) }}°</span>
                  <span v-if="pathPreview.radiusM">R {{ pathPreview.radiusM.toFixed(2) }} m</span>
                </div>
                <button v-if="pathDraft && !exact" @click="pathDraft = null">Finish road ↵</button>
              </template>
            </div>
            <div v-if="tool === 'measure'" class="studio-form">
              <h3>Measure</h3>
              <p>Click a start and end point. This does not change the map.</p>
              <div v-if="measurement" class="studio-readout">{{ measurement.length.toFixed(3) }} m · {{ measurement.angle.toFixed(1) }}°</div>
              <button @click="ruler = []">Clear measurement</button>
            </div>
            <div v-if="['background','calibrate','set-origin'].includes(tool)" class="studio-form">
              <h3>Background</h3>
              <p>{{ map.width }} × {{ map.height }} px · {{ map.meta.resolution.toFixed(5) }} m/px</p>
              <p>Origin {{ map.meta.origin.slice(0,2).map(n=>n.toFixed(3)).join(', ') }} m</p>
              <label class="studio-check"><input type="checkbox" v-model="showBackground">Show SLAM background</label>
              <button :aria-pressed="tool==='calibrate'" @click="choose('calibrate')">Calibrate distance</button>
              <button :aria-pressed="tool==='set-origin'" @click="choose('set-origin')">Set origin</button>
              <button @click="resetOriginBottomLeft">Reset to lower left</button>
            </div>
            <div v-if="tool==='zone' || tool==='zone-rect'" class="studio-form">
              <h3>Draw zone</h3>
              <div class="studio-pair">
                <button :aria-pressed="tool==='zone'" @click="choose('zone')">Polygon</button>
                <button :aria-pressed="tool==='zone-rect'" @click="choose('zone-rect')">Rectangle</button>
              </div>
              <label>Type<select v-model="nextZoneType"><option v-for="z in ZONE_TYPES" :key="z.value" :value="z.value">{{ z.label }}</option></select></label>
              <p>{{ zoneTypeMeta(nextZoneType).hint }}</p>
              <button v-if="zoneDraft?.points.length >= 3" @click="finishZoneDraft">Finish zone ↵</button>
            </div>
            <div v-if="tool==='station'" class="studio-form">
              <h3>Place station</h3>
              <div class="studio-pair station-palette">
                <button v-for="t in stationTypes" :key="t.type" :aria-pressed="nextStationKind===t.type" @click="pickType(t)">
                  <svg width="20" height="20" viewBox="-11 -11 22 22" aria-hidden="true"><StationSymbol :meta="t"/></svg>{{ t.label }}
                </button>
              </div>
              <p>Click to place a standard station. Storage and equipment open setup.</p>
              <button @click="station.begin(nextStationKind)">Dimensions and array</button>
            </div>
            <div v-if="['node','batch-points'].includes(tool)" class="studio-form">
              <h3>Place point</h3>
              <label class="studio-check"><input type="checkbox" v-model="sequentialIds">Sequential IDs</label>
              <label v-if="tool==='node'" class="studio-check"><input type="checkbox" v-model="fastCreate">Connect to previous point</label>
            </div>
            <div v-if="tool==='select' && (selectedNodes.length || chosenEdges.length)" class="studio-form operations">
              <button v-if="station.selected.length>1" @click="station.begin()">Edit stations ({{ station.selected.length }})</button>
              <div v-if="chosenEdges.length" class="studio-pair">
                <button v-for="key in roadTools" :key="key" @click="edit.begin(key)">{{ editLabels[key] }}</button>
              </div>
              <div class="placement-tools">
                <button v-for="key in pointTools" :key="key" @click="edit.begin(key)">{{ editLabels[key] }}</button>
              </div>
            </div>
            <div v-if="selectedNodes.length > 1" class="studio-form">
              <h3>{{ selectedNodes.length }} points</h3>
              <div class="studio-pair">
                <button @click="transform('alignY')">Align row</button>
                <button @click="transform('alignX')">Align column</button>
                <button @click="transform('spreadX')">Distribute X</button>
                <button @click="transform('spreadY')">Distribute Y</button>
                <input type="number" aria-label="Rotation in degrees" v-model.number="rotation">
                <button :disabled="!Number.isFinite(rotation)" @click="transform('rotate')">Rotate °</button>
                <button @click="copySelected">Copy</button>
                <button @click="pasteClipboard">Paste</button>
              </div>
              <button @click="deleteSelected">Delete selection</button>
            </div>
            <div v-if="chosenEdges.length && tool==='select'" class="studio-form">
              <h3>{{ chosenEdges.length }} directed {{ chosenEdges.length===1 ? 'edge' : 'edges' }}</h3>
              <div class="studio-pair" v-if="selectedEdge">
                <button @click="selectSection">Select section</button>
                <button @click="splitSelected">Split in half</button>
              </div>
              <div v-if="chosenEdges.length>1" class="flex items-center gap-1">
                <span class="mr-auto text-xs">Filter by direction</span>
                <button v-for="arrow in ['←','↑','↓','→']" :key="arrow" @click="filterDirection(arrow)">{{ arrow }}</button>
              </div>
              <label v-if="chosenEdges.length>1">Max speed (m/s)<PropertyInput type="number" min="0.01" step="0.1" :value="commonSpeed" placeholder="Mixed" @commit="setGroupSpeed(+$event)"/></label>
              <div class="studio-pair">
                <button @click="directions('both')">Two-way</button>
                <button @click="directions('one')">One-way</button>
              </div>
              <button @click="directions('reverse')">Reverse direction</button>
              <button v-if="selectedEdges.length>1" @click="deleteSelected">Delete selected edges</button>
            </div>
          <ZonePanel
            v-if="selectedZone"
            :zone="selectedZone"
            :map="map"
            @update="updateZoneWithHistory"
            @delete="deleteSelected"
          />
          <div v-else-if="selectedWaypoint">
            <h3 class="mb-3 text-base font-semibold">Edit Node</h3>
            <div class="flex flex-col gap-3">
              <label class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
                Node Id
                <PropertyInput class="studio-id" :value="selectedWaypoint.id" @commit="renameWaypoint"/>
              </label>
              <label class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
                Node Name
                <NInput :value="selectedWaypoint.name || ''" @update:value="(v) => updateWaypointField('name', v)" size="small" />
              </label>
              <label class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
                Node Description
                <NInput
                  type="textarea"
                  :value="selectedWaypoint.description || ''"
                  @update:value="(v) => updateWaypointField('description', v)"
                  size="small"
                  :autosize="{ minRows: 2, maxRows: 4 }"
                />
              </label>
              <div class="studio-pair">
                <label v-for="axis in ['x', 'y']" :key="axis">{{ axis.toUpperCase() }} (m)
                  <PropertyInput type="number" step="0.01" :value="selectedWorld[axis].toFixed(3)" @commit="setPosition(axis, $event)"/>
                </label>
              </div>
              <label class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
                Map Id
                <NInput
                  :value="selectedWaypoint.mapId || ''"
                  @update:value="(v) => updateWaypointField('mapId', v)"
                  size="small"
                  placeholder="e.g. warehouse-f1"
                />
              </label>
              <div>
                <div class="mb-1 text-xs text-slate-500 dark:text-slate-400">Connected Nodes</div>
                <div class="flex flex-wrap gap-1 rounded border border-slate-200 dark:border-slate-700 p-2 min-h-[36px]">
                  <NTag
                    v-for="id in connectedNodes"
                    :key="id"
                    size="small"
                    closable
                    @close="removeConnectionTo(id)"
                  >
                    {{ id }}
                  </NTag>
                  <span v-if="!connectedNodes.length" class="text-[10px] text-(color:--ui-muted)">Nodes…</span>
                </div>
              </div>
              <button v-if="connectedNodes.length===2 && !cornerInfo" class="studio-control" @click="mergeSelected">Merge straight sections</button>
              <div v-if="linkedStations.length" class="studio-form">
                <h3>Interaction point</h3>
                <div v-for="s in linkedStations" :key="s.id">
                  <button @click="selectNode(s.id)">Station · {{ s.id }}</button>
                  <div class="studio-pair mt-1">
                    <button @click="setWaypointOptional('theta',approachHeading(s,selectedWaypoint,'face'))">Face station</button>
                    <button @click="setWaypointOptional('theta',approachHeading(s,selectedWaypoint,'back'))">Back to station</button>
                  </div>
                </div>
                <button @click="setWaypointOptional('theta',undefined)">Any heading</button>
                <p>Set a fixed heading and tolerances below.</p>
              </div>
              <details><summary>Advanced · VDA 5050</summary>
              <div class="rounded border border-slate-200 dark:border-slate-700 p-2">
                <div class="grid grid-cols-2 gap-2">
                  <label class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400" title="Orientation the robot must reach on this node. Empty — any.">
                    Orientation (°)
                    <NInputNumber
                      :value="waypointThetaDeg" size="small" :step="90" clearable placeholder="any"
                      @update:value="(v) => setWaypointOptional('theta', v === null ? undefined : normalizeAngle(degToRad(v)))"
                    />
                  </label>
                  <label class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400" title="How precisely the orientation must be matched">
                    Angle tolerance (°)
                    <NInputNumber
                      :value="waypointAngleTolDeg" size="small" :min="0" :max="180" :step="5" clearable placeholder="exact"
                      @update:value="(v) => setWaypointOptional('allowedDeviationTheta', v === null ? undefined : degToRad(v))"
                    />
                  </label>
                </div>
                <label class="mt-2 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300" title="Ellipse around the node the robot must pass through">
                  Position tolerance
                  <NSwitch
                    size="small" :value="!!selectedWaypoint.allowedDeviationXY"
                    @update:value="(on) => setWaypointOptional('allowedDeviationXY', on ? { a: 0.1, b: 0.1, theta: 0 } : undefined)"
                  />
                </label>
                <div v-if="selectedWaypoint.allowedDeviationXY" class="mt-2 grid grid-cols-3 gap-2">
                  <label class="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Long (m)
                    <NInputNumber :value="selectedWaypoint.allowedDeviationXY.a" size="tiny" :min="0" :step="0.05" :show-button="false"
                                  @update:value="(v) => patchDeviationXY({ a: v ?? 0 })" />
                  </label>
                  <label class="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Short (m)
                    <NInputNumber :value="selectedWaypoint.allowedDeviationXY.b" size="tiny" :min="0" :step="0.05" :show-button="false"
                                  @update:value="(v) => patchDeviationXY({ b: v ?? 0 })" />
                  </label>
                  <label class="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Turn (°)
                    <NInputNumber :value="Number(radToDeg(selectedWaypoint.allowedDeviationXY.theta || 0).toFixed(1))" size="tiny" :step="15" :show-button="false"
                                  @update:value="(v) => patchDeviationXY({ theta: normalizeAngle(degToRad(v ?? 0)) })" />
                  </label>
                </div>
              </div>
              </details>
              <div v-if="cornerInfo" class="rounded border border-slate-200 dark:border-slate-700 p-2">
                <div class="mb-1 text-xs text-slate-600 dark:text-slate-300" title="Replace the corner with an arc of nodes the robot drives along">
                  {{ selectedTurn ? 'Adjust turn radius' : 'Round corner' }}
                </div>
                <input aria-label="Corner radius" type="range" min="0.01" :max="cornerInfo.maxR" step="0.01" v-model.number="filletRadius">
                <div class="flex items-center gap-2">
                  <NInputNumber
                    v-model:value="filletRadius" size="small" :min="0.05" :step="0.25"
                    class="flex-1" placeholder="radius"
                  >
                    <template #suffix>m</template>
                  </NInputNumber>
                  <NButton size="small" type="primary" :disabled="!filletRadius" @click="roundSelectedCorner">{{ selectedTurn ? 'Apply' : 'Round' }}</NButton>
                </div>
                <div class="mt-1 text-[10px] text-(color:--ui-muted)">
                  <span v-if="selectedTurn">{{ selectedTurn.ids.length }} points · radius below {{ cornerInfo.maxR.toFixed(3) }} m</span>
                  <span v-else>Turn {{ cornerInfo.deg }}° · max radius {{ cornerInfo.maxR.toFixed(2) }} m</span>
                </div>
              </div>
              <ActionListEditor scope="node" :actions="selectedWaypoint.actions || []" @update:actions="updateWaypointActions" />
              <div class="mt-2 flex gap-2">
                <button class="rounded border border-red-300 dark:border-red-800 px-3 py-2 text-sm text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40" @click="deleteSelected">Delete</button>
              </div>
            </div>
          </div>

          <div v-else-if="selectedStation">
            <h3 class="mb-3 text-base font-semibold">Edit Station</h3>
            <div class="flex flex-col gap-3">
              <label class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
                Station Id
                <div class="font-mono text-sm">{{ selectedStation.id }}</div>
              </label>
              <label class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
                Name
                <NInput :value="selectedStation.name || selectedStation.id" @update:value="(v) => updateStationField('name', v)" size="small" />
              </label>
              <div class="studio-form">
                <button @click="station.begin()">{{ stationMeta(selectedStation).label }} · Station setup</button>
                <p v-if="stationSpec(selectedStation)">{{ selectedStation.compassStation.width }} × {{ selectedStation.compassStation.length }} m · {{ selectedStation.compassStation.angle }}°</p>
              </div>
              <div class="studio-pair">
                <label v-for="axis in ['x', 'y']" :key="axis">{{ axis.toUpperCase() }} (m)
                  <PropertyInput type="number" step="0.01" :value="selectedWorld[axis].toFixed(3)" @commit="setPosition(axis, $event)"/>
                </label>
              </div>
              <div class="studio-form">
                <label>Description<NInput :value="selectedStation.description || ''" size="small" @update:value="v => updateStationField('description',v)"/></label>
                <h3>Approach points</h3>
                <p v-if="directStation">Roads connect directly. Route Check uses the station itself.</p>
                <p v-else-if="!selectedStation.interactionNodeIds.length">Link a road point or add one in Station setup.</p>
                <div v-for="id in selectedStation.interactionNodeIds" :key="id" class="station-access">
                  <button :disabled="!nodes[id]" @click="selectNode(id)">{{ id }}</button>
                  <button :title="'Remove ' + id" @click="updateStationField('interactionNodeIds', selectedStation.interactionNodeIds.filter(p => p !== id))">×</button>
                </div>
                <button @click="showRoute(null,selectedStation.id)">Check route to station</button>
                <button :aria-pressed="!!pickingStation" @click="pickingStation = pickingStation ? null : selectedStation.id">
                  {{ pickingStation ? 'Cancel selection' : 'Pick on map' }}
                </button>
              </div>
              <div class="mt-2 flex gap-2">
                <button class="rounded border border-red-300 dark:border-red-800 px-3 py-2 text-sm text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40" @click="deleteSelected">Delete</button>
              </div>
            </div>
          </div>

          <EdgePanel
            v-else-if="selectedEdge"
            :edge="selectedEdge"
            :length-meters="selectedEdgeLength"
            @update="updateEdge"
            @delete="deleteSelected"
          />
          </template>
        </div>
      </aside>
    </div>
    <footer class="studio-bottom">
      <span v-if="map.dirty && !draftStatus?.error" class="dirty">
        {{ draftStatus?.pending ? 'Saving draft…' : 'Local draft' }}
        {{ draftStatus?.savedAt ? new Date(draftStatus.savedAt).toLocaleTimeString('en-GB') : '' }}
      </span>
      <span class="studio-hint" :title="hint">{{ hint }}</span>
      <span class="studio-coords">{{ cursorWorld ? 'X ' + cursorWorld.x.toFixed(2) + '   Y ' + cursorWorld.y.toFixed(2) + ' m' : 'X —   Y —' }}</span>
      <span>{{ Math.round(zoomLevel*100) }}%</span>
      <label><input type="checkbox" v-model="snapToGrid">Snap</label>
      <label>Grid <PropertyInput type="number" min="0.01" max="1000" step="0.1" :value="gridInterval"
        @commit="gridInterval=Math.max(0.01,Math.min(1000,+$event || 1))"/> m</label>
      <button @click="inspect" :class="{ dirty: errorCount }">{{ issueCounts(errorCount, issues.length) }}</button>
    </footer>
    <SaveReview v-if="showReview" :map="map" :base="store.saved(map.id)" :issues="issues"
      @cancel="showReview=false" @inspect="showReview=false; inspect()" @confirm="saveToBackend" />
    <MapCopyDialog v-if="showCopy" :source="map" title="Save As" @close="showCopy=false" @created="copyCreated" />
    <NModal v-model:show="showConflict" preset="card" title="Map version conflict"
      style="width:min(500px,calc(100vw - 24px))" :closable="!saving" :mask-closable="!saving" :close-on-esc="!saving">
      <div class="grid gap-3 text-sm">
        <p>Your draft is based on v{{ map.version }}. FMS Server has a different version{{ conflictVersion ? ' · v' + conflictVersion : '' }}.</p>
        <p v-if="draftStatus?.legacy" class="text-amber-600">This earlier draft uses the current server background. Check its alignment before creating a copy.</p>
        <p>Save a separate copy to keep your changes. Reloading discards this draft.</p>
        <button class="text-left text-(--ui-link)" @click="downloadMap(map)">Export COMPASS JSON</button>
        <div class="flex flex-wrap justify-end gap-2">
          <NButton :disabled="saving" @click="showConflict=false">Keep editing</NButton>
          <NButton :loading="saving" @click="reloadFromServer">Discard &amp; reload</NButton>
          <NButton type="primary" :disabled="saving" @click="startCopy">Save As</NButton>
        </div>
      </div>
    </NModal>

    <NModal
      v-model:show="showPreview"
      preset="card"
      title="Export preview"
      style="width: 90vw; max-width: 900px"
      :bordered="false"
      :segmented="{ content: 'soft' }"
    >
      <NTabs v-model:value="previewTab" type="line">
        <NTabPane name="geojson" tab="Nav2 GeoJSON (Route Server)">
          <div class="mb-2 flex justify-end gap-2">
            <NButton size="tiny" @click="copyToClipboard(previewGeoJson, 'GeoJSON')">Copy</NButton>
            <NButton size="tiny" type="primary" @click="doExportGeoJson">Download</NButton>
          </div>
          <pre class="max-h-[60vh] overflow-auto rounded bg-slate-900 p-4 font-mono text-[11px] leading-relaxed text-emerald-200">{{ previewGeoJson }}</pre>
        </NTabPane>
        <NTabPane name="lif" tab="LIF 1.0.0">
          <div class="mb-2 flex justify-end gap-2">
            <NButton size="tiny" @click="copyToClipboard(previewLif, 'LIF')">Copy</NButton>
            <NButton size="tiny" type="primary" @click="doExportLif">Download</NButton>
          </div>
          <pre class="max-h-[60vh] overflow-auto rounded bg-slate-900 p-4 font-mono text-[11px] leading-relaxed text-sky-200">{{ previewLif }}</pre>
        </NTabPane>
        <NTabPane name="zoneset" :tab="`Zone set (${(map.zones || []).length})`">
          <div class="mb-2 flex justify-end gap-2">
            <NButton size="tiny" @click="copyToClipboard(previewZoneSet, 'Zone set')">Copy</NButton>
            <NButton size="tiny" type="primary" @click="doExportZoneSet">Download</NButton>
          </div>
          <pre class="max-h-[60vh] overflow-auto rounded bg-slate-900 p-4 font-mono text-[11px] leading-relaxed text-amber-200">{{ previewZoneSet }}</pre>
        </NTabPane>
        <NTabPane name="validate" :tab="`Validate (${validation.errors.length}⛔ / ${validation.warnings.length}⚠)`">
          <div v-if="!validation.errors.length && !validation.warnings.length" class="rounded bg-emerald-50 dark:bg-emerald-950/40 p-4 text-sm text-emerald-800 dark:text-emerald-300">
            ✅ No problems found — safe to export.
          </div>
          <div v-else class="space-y-3">
            <div v-if="validation.errors.length">
              <div class="mb-1 text-xs font-semibold uppercase tracking-wider text-red-700 dark:text-red-400">Errors ({{ validation.errors.length }})</div>
              <ul class="space-y-1 rounded bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-900 dark:text-red-200">
                <li v-for="(e, i) in validation.errors" :key="'e' + i" class="font-mono">⛔ {{ e }}</li>
              </ul>
            </div>
            <div v-if="validation.warnings.length">
              <div class="mb-1 text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">Warnings ({{ validation.warnings.length }})</div>
              <ul class="space-y-1 rounded bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200">
                <li v-for="(w, i) in validation.warnings" :key="'w' + i" class="font-mono">⚠ {{ w }}</li>
              </ul>
            </div>
          </div>
        </NTabPane>
      </NTabs>
    </NModal>

    <NModal
      v-model:show="showHelp"
      preset="card"
      title="Keyboard shortcuts"
      style="width: 560px"
      :bordered="false"
    >
      <div class="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
        <template v-for="s in SHORTCUTS" :key="s.keys">
          <kbd class="rounded border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-950 px-2 py-0.5 font-mono text-xs">{{ s.keys }}</kbd>
          <span class="text-slate-700 dark:text-slate-200">{{ s.desc }}</span>
        </template>
      </div>
    </NModal>
  </div>
</template>

<style src="../components/editor/studio.css"></style>
<style scoped>
.zoom-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  color: var(--ui-muted);
  border-bottom: 1px solid var(--ui-border);
  transition: background 0.15s;
}
.zoom-btn:last-child { border-bottom: none; }
.zoom-btn:hover { background: var(--ui-raised); }
:deep(.v-ng-text) {
  paint-order: stroke;
  stroke: var(--ui-canvas);
  stroke-width: 2px;
  stroke-linejoin: round;
}
</style>
