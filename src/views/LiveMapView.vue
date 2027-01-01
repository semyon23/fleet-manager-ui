<script setup>
import { stationVisible } from '../lib/stations'
import { useRobotsStore } from '../stores/robots'
import { useAlarmsStore } from '../stores/alarms'
import { useMapsStore } from '../stores/maps'
import { NSelect, NButton, NPopover } from 'naive-ui'
import { ref, shallowRef, computed, watch, watchEffect, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useTheme } from '../composables/useTheme'
import { hasPosition, isLastReported as lastKnown, liveGroups, liveMapId, matchesLiveFilter, robotSearchText, sameRegistration } from '../lib/fleet'
import { footprintPx } from '../lib/robotLook'
import { useMapTraffic } from '../composables/useMapTraffic'
import { routeGeometry, lastKnownProgress, toPolyline, routeColorFor } from '../lib/robotRoutes'
import { controlRouteGeometry } from '../lib/controlRoutes'
import { trafficOwner, withTrafficLoads } from '../lib/controlTrafficView'
import { reservationLabels, reservationShapes, reservationsAt, resourceName } from '../lib/trafficReservations'
import { differentInstance, labelLayout, metricGrid, sameMapFrame, wheelFactor, ZOOM_MIN, ZOOM_MAX } from '../lib/liveMap'
import { compatibleFrame, sameViewRobot } from '../lib/liveMapSession'
import { sortByAlarmPriority } from '../lib/liveAlarms'
import { sortByAttention } from '../lib/robotAttention'
import { formatEventTime } from '../lib/journal'
import { diagnoseRobot } from '../lib/robotDiagnostics'
import { worldToPixel } from '../lib/nav2meta'
import { useLiveTraffic } from '../composables/useLiveTraffic'
import { useLiveAttention } from '../composables/useLiveAttention'
import { useLiveMapVersion } from '../composables/useLiveMapVersion'
import { useMapApplication } from '../composables/useMapApplication'
import { applicationLabel } from '../lib/mapApplication'
import { useLiveMapSession } from '../composables/useLiveMapSession'
import { useMapInspection } from '../composables/useMapInspection'
import { usePositionStatus } from '../composables/usePositionStatus'
import { routeReferences } from '../lib/mapInspection'
import { sharedRouteSections } from '../lib/sharedRoutes'
import { profiles } from '../lib/mapProfiles'
import { visitsByStation } from '../lib/stationVisits'
import { controlVisitsByStation } from '../lib/controlStationVisits'
import { useStationFeed } from '../composables/useStationFeed'
import { stationFilters } from '../lib/stationOverview'
import MapLookup from '../components/live/MapLookup.vue'
import MapInspector from '../components/live/MapInspector.vue'
import { useMapLayers } from '../composables/useMapLayers'
import { useMapFullscreen } from '../composables/useMapFullscreen'
import AppClock from '../components/AppClock.vue'
import MonitoringAlarms from '../components/live/MonitoringAlarms.vue'
import SharedRoutes from '../components/live/SharedRoutes.vue'
import TrafficReservations from '../components/live/TrafficReservations.vue'
import MapLayers from '../components/live/MapLayers.vue'
import MapNetwork from '../components/live/MapNetwork.vue'
import MapTools from '../components/live/MapTools.vue'
import RobotMarker from '../components/live/RobotMarker.vue'
import RobotDetails from '../components/live/RobotDetails.vue'
import LiveRobotList from '../components/LiveRobotList.vue'
import FleetStatusCounters from '../components/FleetStatusCounters.vue'

const { isDark } = useTheme()
const robots = useRobotsStore()
const alarms = useAlarmsStore()
const maps = useMapsStore()
const route = useRoute()
const router = useRouter()
const { fullscreen, toggleFullscreen, exitFullscreen } = useMapFullscreen()
const operatorCamera = shallowRef(null)

const selectedId = ref(null)
const selectedMapId = ref(null)
const following = ref(false)
const detailsOpen = ref(false)
const detailsToggle = ref(null)
const query = ref('')
const search = computed(() => query.value.trim().toLowerCase())
const rosterToggle = ref(null)
const listOpen = ref(false)
const fleetFilter = ref('ALL')
const activity = ref('all')
const lookupOpen = ref(false)
const filters = ref(stationFilters())
const session = useLiveMapSession(currentView)
const resume = shallowRef(session.initial)

function currentView() {
  if (resume.value || version.value.replaced) return null
  return {
    map: activeMap.value, ...cameraSnapshot(), stationId: station.value?.id,
    stationFilters: filters.value,
    robot: selected.value, listOpen: listOpen.value, detailsOpen: detailsOpen.value,
    group: fleetFilter.value, activity: activity.value, query: query.value,
  }
}

const { now, staleIds, staleStates } = usePositionStatus()
const isLastReported = robot => staleStates.value.has(robot.id)
const stalePosition = robot => isLastReported(robot) || staleIds.value.has(robot.id)
const { activeMap, selection: version, needsReload, routesAllowed: versionAllowsRoutes, positionsAllowed: versionAllowsPositions,
  check: checkMap, reload: reloadMap, retry: retryMap } = useLiveMapVersion(selectedMapId)
const { state: application, network: appliedNetwork, refresh: checkApplication, verify: verifyApplication } =
  useMapApplication(() => activeMap.value)
const applicationReady = computed(() => !activeMap.value?.mapInstanceId ||
  (!!appliedNetwork.value && application.value.data.inputsAvailable))
const routesAllowed = computed(() => versionAllowsRoutes.value && applicationReady.value)
const positionsAllowed = computed(() => versionAllowsPositions.value && applicationReady.value)
const trafficFeed = useMapTraffic({
  fleet: robots, map: activeMap, published: versionAllowsRoutes, application, applicationReady, staleStates, now,
  rereadMap: () => Promise.all([checkMap(), verifyApplication()]),
})
const { state: controlFeed, snapshot: controlSnapshot, control: trafficIndex, legacyMode,
  controlStatus, routesStale, compatibleRoutes, routeStatus, routeNotice } = trafficFeed
const stationsFeed = useStationFeed({ snapshot: controlSnapshot, controlStatus, legacyMode })

function mapRobot(robot) {
  return robot && controlStatus.value === 'ready' && !isLastReported(robot)
    ? withTrafficLoads(trafficIndex.value, robot) : robot
}

const selected = computed(() => mapRobot(robots.byId.get(selectedId.value)))
const lastReported = computed(() => selected.value && isLastReported(selected.value))
const selectedPositionStale = computed(() => selected.value && stalePosition(selected.value))
const mapFleet = computed(() => robots.robots.filter(r => selectedMapId.value && liveMapId(r) === selectedMapId.value).map(mapRobot))
const applicationNotice = computed(() => {
  if (applicationReady.value) return ''
  if (application.value.status === 'current' && application.value.data.applicationStatus === 'ACTIVE') {
    return application.value.data.inputsAvailable ? 'Active network unavailable for this map' : 'Control map inputs unavailable'
  }
  const label = applicationLabel(application.value)
  const code = application.value.data?.applicationError?.code
  return code ? label + ' · ' + code : label
})

// Пикселей карты в одном экранном пикселе (SVG вписан в окно, preserveAspectRatio meet, и ещё zoom) —
// для того, что на экране должно быть одного размера при любом zoom: робот, подписи
const perScreenPx = computed(() => {
  const fit = Math.min(svgBox.value.w / viewSize.value.w, svgBox.value.h / viewSize.value.h) || 1
  return 1 / (zoom.value * fit)
})

const PADDING = 60
const mapPlane = ref(null)
const { inspecting, item, hits, highlight, index, mode, locate, pick, inspectAt, restoreStation } =
  useMapInspection(activeMap, mapPlane, PADDING, perScreenPx, target => {
    stopWheel()
    locating.value = true
    following.value = false
    mapPicked.value = true
    if (window.matchMedia('(max-width: 960px)').matches) listOpen.value = false
    cameraCenter.value = { x: target.x + PADDING, y: target.y + PADDING }
  })

const station = computed(() => item.value?.kind === 'station' ? item.value : null)
const needsStationVisits = computed(() => station.value != null ||
  (lookupOpen.value && filters.value.tab === 'stations' && !!activeMap.value?.stations.length))
const needsLegacyVisits = computed(() => routesAllowed.value && needsStationVisits.value && stationsFeed.legacy.value)
const selectedForTraffic = () => {
  const robot = selected.value
  return robot?.lastStateAt && !lastReported.value && (detailsOpen.value || !robot.driving) ? robot : null
}
const { waiting: missionWaiting, missionFor, snapshot: diagnosticMission, failed: missionReadFailed, nextFor, missions, missionStatus } =
  useLiveTraffic({ fleet: robots, mapFleet, map: activeMap, selected: selectedForTraffic,
    needsStationVisits: needsLegacyVisits, legacyWaiting: legacyMode })
const waiting = computed(() => legacyMode.value ? missionWaiting.value : trafficFeed.waiting.value)
const trafficFailed = computed(() => legacyMode.value ? missionReadFailed.value :
  ['ready', 'stale', 'unavailable'].includes(controlStatus.value) && !waiting.value)

function routeFor(robot) {
  return trafficFeed.routeFor(robot, robot && missionFor(robot))
}

function owner(registrationId) {
  return trafficOwner(trafficIndex.value, registrationId, robots.byId)
}

const selectedTraffic = computed(() => {
  const report = trafficFeed.reportFor(selected.value, diagnosticMission.value.mission)
  if (!report || (!report.route && !report.decision && !report.wait && report.participant.reconciliation === 'CURRENT')) return null
  const current = controlStatus.value === 'ready' && !lastReported.value && report.participant.reconciliation === 'CURRENT' &&
    (!report.route || !lastKnownProgress(report.route, diagnosticMission.value.mission))
  return {
    ...report, current, capturedAt: controlSnapshot.value.capturedAt,
    blockers: report.wait?.blockerIds?.map(owner) || [],
    cycleMembers: report.wait?.cycleMembers?.map(owner),
  }
})

const inspectedReservations = computed(() => {
  if (!item.value || legacyMode.value) return null
  const reservations = controlSnapshot.value?.reservations
  const rows = reservations ? reservationsAt(reservations, item.value).map(r => ({
    id: r.reservationId, label: reservationLabels[r.kind] || r.kind,
    owner: owner(r.ownerRegistrationId ?? r.requesterRegistrationId),
    resource: resourceName(r.resourceId && { type: r.resourceType, id: r.resourceId }),
    direction: r.laneDirection ?? r.direction,
  })) : []
  return { rows, status: controlStatus.value }
})

const stationStatus = computed(() => {
  if (!versionAllowsRoutes.value) return 'map'
  if (stationsFeed.frame.value) return stationsFeed.current.value ? 'ready' : 'stale'
  if (!routesAllowed.value) return 'map'
  if (stationsFeed.legacy.value) return missionStatus.value
  return controlStatus.value === 'unavailable' ? 'unavailable' : 'loading'
})
const stationVisits = computed(() => {
  if (!needsStationVisits.value || !versionAllowsRoutes.value) return null
  const frame = stationsFeed.frame.value
  if (frame) return controlVisitsByStation({
    map: activeMap.value, snapshot: frame, current: stationsFeed.current.value,
    robots: robots.byId, missions: missions.value,
  })
  if (!needsLegacyVisits.value || !missions.value) return null
  return visitsByStation({
    map: activeMap.value, missions: missions.value.values(),
    robots: robots.byId, staleStates: staleStates.value,
  })
})
const visits = computed(() => station.value
  ? stationVisits.value?.get(station.value.id) ?? { status: stationStatus.value }
  : null)

const diagnosis = computed(() => {
  const result = diagnoseRobot(selected.value, diagnosticMission.value.mission, {
    pollError: !!robots.lastPollError, stale: lastReported.value, missionTraffic: legacyMode.value,
  })
  if (result.kind === 'unexplained' && selectedTraffic.value?.current && selectedTraffic.value.wait) {
    return { ...result, kind: 'reported', title: 'Waiting for traffic clearance', source: 'Control traffic',
      waitingForTraffic: true, at: selectedTraffic.value.wait.since }
  }
  return result
})

const alarmFilter = computed(() => fleetFilter.value === 'WITH_ALARMS')
const alarmsStale = computed(() => alarms.staleAt(now.value.getTime()))
const attention = useLiveAttention({ activity, fleet: robots, staleStates, missionFor, alarms, alarmsStale })
const overview = computed(() => liveGroups(mapFleet.value, staleStates.value, waiting.value, alarms.activeByRobot))
const counts = computed(() => overview.value.counts)
function matchesStatus(robot) {
  if (fleetFilter.value !== 'ALL' && !overview.value.groups.get(robot.id)?.includes(fleetFilter.value)) return false
  if (attention.value) {
    if (!attention.value.issues.has(robot.id)) return false
  } else if (!matchesLiveFilter(robot, activity.value, isLastReported(robot))) return false
  const text = search.value
  if (!text || robotSearchText(robot).includes(text) || robot.mission?.toLowerCase().includes(text) || goalText(robot).includes(text)) return true
  if (attention.value?.issues.get(robot.id)?.label.toLowerCase().includes(text)) return true
  if (attention.value && alarmsStale.value) return false
  return (alarmFilter.value || !!attention.value) && alarms.activeByRobot.get(robot.id)?.items.some(a =>
    a.code.toLowerCase().includes(text) || a.title.toLowerCase().includes(text))
}
const filtering = computed(() => fleetFilter.value !== 'ALL' || activity.value !== 'all' || !!search.value)
const matchingFleet = computed(() => filtering.value ? mapFleet.value.filter(matchesStatus) : mapFleet.value)
function orderedRoster(fleet) {
  if (attention.value) return sortByAttention(fleet, attention.value.issues)
  return alarmFilter.value ? sortByAlarmPriority(fleet, alarms.activeByRobot) : fleet
}
const roster = computed(() => orderedRoster(matchingFleet.value))
const unknown = computed(() => orderedRoster(robots.robots.filter(r => !liveMapId(r) && matchesStatus(r))))
const rosterEmptyMessage = computed(() => {
  if (attention.value?.unavailable) return ''
  if (!robots.lastPollAt) return robots.lastPollError ? 'Fleet unavailable' : 'Loading robots…'
  if (alarmFilter.value && !alarms.hasLoaded) return alarms.error ? 'Alarm data unavailable' : 'Checking alarms…'
  if (attention.value && !search.value && fleetFilter.value === 'ALL') {
    if (!alarms.hasLoaded && !alarms.error) return 'Checking alarms…'
    if (alarmsStale.value || trafficFailed.value) return 'Attention list may be incomplete'
    if (!waiting.value) return 'Checking missions…'
    return 'No robots need attention on this map'
  }
  if (search.value || activity.value !== 'all') return 'No robots match these filters'
  if (alarmFilter.value) return alarmsStale.value ? 'Alarm updates unavailable' : 'No robots with active alarms on this map'
  if (fleetFilter.value === 'WAITING') return waiting.value ? 'No robots waiting for traffic' : 'Waiting count unavailable'
  return fleetFilter.value === 'ALL' ? 'No robots on this map' : 'No robots in this group'
})
function selectFleetFilter(key) {
  resume.value = null
  fleetFilter.value = key
  query.value = ''
  activity.value = 'all'
  listOpen.value = true
}
function toggleList() {
  resume.value = null
  listOpen.value = !listOpen.value
  if (!listOpen.value) query.value = ''
}

function focusRobot(id) {
  selectedId.value = id
  following.value = !!id
  if (id) {
    if (window.matchMedia('(max-width: 960px)').matches) listOpen.value = false
    mapPicked.value = true
    detailsOpen.value = true
  }
}

function selectRobot(id) {
  resume.value = null
  mode(false)
  if (filtering.value && !inFilteredList(id)) {
    fleetFilter.value = 'ALL'
    activity.value = 'all'
    query.value = ''
  }
  if (route.query.robotId === id) focusRobot(id)
  else router.replace({ query: { ...route.query, robotId: id, loadId: undefined, mapId: undefined, nodeId: undefined } })
}

function inFilteredList(id) {
  return matchingFleet.value.some(robot => robot.id === id) ||
    (attention.value && unknown.value.some(robot => robot.id === id))
}

// Карт может быть несколько сразу: робот на той, что в его pose.mapId. Пока оператор карту не выбрал сам —
// показываем ту, на которой есть роботы (роботы приходят опросом позже карт), иначе первую.
const mapPicked = ref(false)
const linkedPoint = computed(() => {
  const { mapId, nodeId, robotId } = route.query
  if (!robotId && typeof mapId === 'string' && mapId && typeof nodeId === 'string' && nodeId) return { mapId, nodeId }
  return null
})
watch(() => route.query.robotId, (id) => {
  if (route.name !== 'live' || (id && resume.value?.robot?.id === id)) return
  // Ссылка из Events или из истории браузера должна открыть робота даже вне выбранной группы.
  if (id && filtering.value && !inFilteredList(id)) {
    fleetFilter.value = 'ALL'
    activity.value = 'all'
    query.value = ''
  }
  focusRobot(typeof id === 'string' && id ? id : null)
}, { immediate: true })

function clearSelection() {
  if (route.name === 'live' && route.query.robotId) {
    router.replace({ query: { ...route.query, robotId: undefined, loadId: undefined } })
  }
  focusRobot(null)
  detailsOpen.value = false
}

watch(selected, (robot, previous) => {
  if (!previous || previous.id !== selectedId.value || robots.lastPollError) return
  if (!sameRegistration(previous, robot)) clearSelection()
})
watch(() => {
  if (!filtering.value || !selectedId.value || !robots.lastPollAt || robots.lastPollError) return false
  // A suspended or failed poll cannot confirm that a robot has left the queue.
  if (fleetFilter.value === 'WAITING' && !waiting.value) return false
  if (fleetFilter.value === 'WITH_ALARMS' && !alarms.hasLoaded) return false
  if (attention.value && (!alarms.hasLoaded || (selected.value?.mission && !waiting.value))) return false
  if (search.value && selected.value?.mission && (!waiting.value || ['idle', 'loading'].includes(routeStatus.value))) return false
  return !selected.value || !matchesStatus(selected.value)
}, (outsideGroup) => {
  if (!outsideGroup) return
  if (following.value) zoomReset()
  clearSelection()
})
watchEffect(() => {
  if (linkedPoint.value) {
    selectedMapId.value = linkedPoint.value.mapId
    return
  }
  if (following.value && selected.value && liveMapId(selected.value)) {
    selectedMapId.value = liveMapId(selected.value)
    return
  }
  if (mapPicked.value && maps.saved(selectedMapId.value)) return
  if (resume.value && maps.maps.length) {
    if (maps.saved(resume.value.map.id)) {
      selectedMapId.value = resume.value.map.id
      mapPicked.value = true
      return
    }
    resume.value = null
    clearSelection()
  }
  const withRobots = maps.maps.find((m) => robots.robots.some((r) => liveMapId(r) === m.id))
  selectedMapId.value = (withRobots || maps.maps[0])?.id || null
})
function pickMap(id) {
  resume.value = null
  selectedMapId.value = id
  mapPicked.value = true
  focusRobot(null)
  query.value = ''
  detailsOpen.value = false
  if (route.query.robotId || linkedPoint.value) {
    router.replace({ query: { ...route.query, robotId: undefined, loadId: undefined, mapId: undefined, nodeId: undefined } })
  }
}

const versionOpen = ref(false)
const checkedAt = computed(() => version.value.checkedAt
  ? new Date(version.value.checkedAt).toLocaleTimeString('en-GB') : '')
const mapNotice = computed(() => {
  const { map, published, error, replaced } = version.value
  if (!map) return ''
  if (error === 'changed') return 'Map changed during reload. Check the version again.'
  if (error === 'reload') return 'Could not reload the map. Showing v' + map.version
  if (error === 'check') return 'Map verification unavailable' + (checkedAt.value ? ' · Last checked ' + checkedAt.value : '')
  if (published === null) return 'Map no longer listed · Showing last saved copy'
  if (!needsReload.value) return ''
  if (replaced) return 'Map replaced · Reload to view the new map'
  if (map.version === published.version) return 'Map geometry changed · Reload to view the new map'
  return 'New map version available · v' + map.version + ' → v' + published.version
})
watch([selectedMapId, mapNotice], () => { versionOpen.value = false })
const mapOptions = computed(() =>
  maps.maps.length ? maps.maps.map((m) => ({ label: m.name, value: m.id })) : [],
)

function closeDetails() {
  detailsOpen.value = false
  detailsToggle.value.focus()
}

// Размер окна карты на экране — следим, чтобы знать, сколько экранных пикселей в пикселе карты
const svgBox = ref({ w: 0, h: 0 })
let resizeObserver = null
onMounted(() => {
  resizeObserver = new ResizeObserver(([entry]) => {
    svgBox.value = { w: entry.contentRect.width, h: entry.contentRect.height }
  })
  if (!svgRef.value) return
  const rect = svgRef.value.getBoundingClientRect()   // сразу, не дожидаясь первого события
  svgBox.value = { w: rect.width, h: rect.height }
  resizeObserver.observe(svgRef.value)
})
onBeforeUnmount(() => resizeObserver?.disconnect())
// Нижний предел сохраняет различимыми указатель направления и груз на общем плане.
const robotSize = computed(() =>
  footprintPx(activeMap.value?.meta?.resolution, (svgBox.value.w < 520 ? 28 : 38) * perScreenPx.value))

const positionedRobots = computed(previous => {
  const fleet = fullscreen.value ? mapFleet.value : matchingFleet.value
  const visible = positionsAllowed.value ? fleet.filter(hasPosition) : []
  // Pose changes move the markers without rebuilding the shared route index.
  return previous?.length === visible.length && visible.every((r, i) => previous[i] === r) ? previous : visible
})

// === Слои карты: что показывать — выбирает оператор, запоминаем в этом браузере ===
const { profile, layers: preferences } = useMapLayers()
const layers = computed(() => fullscreen.value ? profiles.Monitoring : preferences.value)
const showRobotRoutes = computed(() => layers.value.routes || layers.value.planned || layers.value.goals)

const controlContours = computed(() => layers.value.reservations && controlSnapshot.value
  ? reservationShapes(controlSnapshot.value.reservations, activeMap.value, PADDING) : [])
const staleStarts = new Map()

const ZOOM_STEP = 1.25
const zoom = ref(1)
const cameraCenter = ref(null)
const locating = ref(false)

const limitZoom = value => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, value))
let wheelFrame = null
let wheelTarget = 1
let wheelAnchor
let lastFrameAt

function stopWheel() {
  if (wheelFrame !== null) cancelAnimationFrame(wheelFrame)
  wheelFrame = null
}
onBeforeUnmount(stopWheel)
watch([following, svgBox], stopWheel)

function changeZoom(direction) {
  stopWheel()
  zoom.value = limitZoom(zoom.value * ZOOM_STEP ** direction)
}

// Keep the same map point under the cursor at every frame. In follow mode the robot stays centered.
function applyWheel(value) {
  const oldUnit = perScreenPx.value
  zoom.value = value
  if (following.value && selectedMarker.value) return
  const delta = oldUnit - perScreenPx.value
  cameraCenter.value = {
    x: center.value.x + wheelAnchor.x * delta,
    y: center.value.y + wheelAnchor.y * delta,
  }
}

function animateWheel(now) {
  const elapsed = Math.max(0, now - lastFrameAt)
  lastFrameAt = now
  const remaining = Math.log(wheelTarget / zoom.value) * Math.exp(-elapsed / 45)
  const done = Math.abs(remaining) < 0.001
  applyWheel(done ? wheelTarget : wheelTarget * Math.exp(-remaining))
  wheelFrame = done ? null : requestAnimationFrame(animateWheel)
}

function wheelZoom(event) {
  const mode = event.deltaMode
  if (!event.deltaY || !activeMap.value || isDragging.value) return
  locating.value = false
  const factor = wheelFactor(event.deltaY, mode)
  // Reverse immediately instead of finishing the pending zoom in the old direction.
  if (wheelFrame === null || (wheelTarget - zoom.value) * (factor - 1) < 0) wheelTarget = zoom.value
  wheelTarget = limitZoom(wheelTarget * factor)
  if (wheelTarget === zoom.value) return stopWheel()
  const box = event.currentTarget.getBoundingClientRect()
  wheelAnchor = { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    stopWheel()
    applyWheel(wheelTarget)
  } else if (wheelFrame === null) {
    lastFrameAt = performance.now()
    wheelFrame = requestAnimationFrame(animateWheel)
  }
}
function centerMap() {
  stopWheel()
  locating.value = false
  following.value = false
  cameraCenter.value = null
}
function zoomReset() {
  centerMap()
  zoom.value = 1
}

function cameraSnapshot() {
  const saved = operatorCamera.value
  if (!saved) return { zoom: zoom.value, center: cameraCenter.value, following: following.value }
  return { ...saved, following: saved.following && saved.robotId === selectedId.value }
}

watch(fullscreen, enabled => {
  stopWheel()
  isDragging.value = false
  dragStart = null
  if (enabled) {
    operatorCamera.value = { ...cameraSnapshot(), robotId: selectedId.value }
    versionOpen.value = false
    zoomReset()
  } else if (operatorCamera.value) {
    const saved = cameraSnapshot()
    zoom.value = saved.zoom
    cameraCenter.value = saved.center
    following.value = saved.following && !!selected.value
    operatorCamera.value = null
  }
}, { flush: 'sync' })

function resetView() {
  pickMap(selectedMapId.value)
  resetLookup()
  mode(false)
  zoomReset()
  fleetFilter.value = 'ALL'
  activity.value = 'all'
  listOpen.value = false
  session.forget(selectedMapId.value)
}

function resetLookup() {
  lookupOpen.value = false
  filters.value = stationFilters()
}

watch(() => version.value.replaced, replaced => {
  if (!replaced) return
  exitFullscreen()
  resume.value = null
  session.forget(selectedMapId.value)
  clearSelection()
  zoomReset()
})

watch(activeMap, (map, previous) => {
  if (previous && fullscreen.value) exitFullscreen()
  if (previous) resetLookup()
  if (previous && map?.id === previous.id) return
  stopWheel()
  if (previous) session.rememberCamera(previous, zoom.value, following.value ? null : cameraCenter.value)
  const camera = map && session.cameraFor(map)
  cameraCenter.value = camera?.center ?? null
  zoom.value = camera?.zoom ?? 1
}, { immediate: true, flush: 'sync' })

const previousPaths = new WeakSet()
watch(activeMap, (map, previous) => {
  if (!map || !previous || map.id !== previous.id) return
  // Wait for new robot paths instead of projecting cached MQTT lines onto a new graph.
  for (const robot of mapFleet.value) {
    if (robot.path) previousPaths.add(robot.path)
  }
  const replaced = differentInstance(map, previous)
  if (replaced) clearSelection()
  if (!sameMapFrame(map, previous) || replaced) zoomReset()
})

const viewSize = computed(() =>
  activeMap.value ? { w: activeMap.value.width + PADDING * 2, h: activeMap.value.height + PADDING * 2 } : { w: 700, h: 600 },
)
// SVG, подложка, сетка и роботы используют одну систему координат карты.
const center = computed(() => cameraCenter.value ?? { x: viewSize.value.w / 2, y: viewSize.value.h / 2 })
const viewport = computed(() => {
  const width = svgBox.value.w > 0 ? svgBox.value.w * perScreenPx.value : viewSize.value.w
  const height = svgBox.value.h > 0 ? svgBox.value.h * perScreenPx.value : viewSize.value.h
  return { x: center.value.x - width / 2, y: center.value.y - height / 2, width, height }
})
const viewBox = computed(() => {
  const { width, height } = viewport.value
  return `${-width / 2} ${-height / 2} ${width} ${height}`
})
const grid = computed(() => metricGrid(activeMap.value?.meta.resolution, perScreenPx.value))

const svgRef = ref(null)
// A step identifies a published map and a node, independently of the robot's current pose.
const missingPoint = ref('')
watch([linkedPoint, index], ([link, objects]) => {
  missingPoint.value = ''
  if (!link || !objects || activeMap.value.id !== link.mapId) return
  const target = objects.nodes.get(link.nodeId)
  if (target) pick(target)
  else {
    mode(false)
    missingPoint.value = link.nodeId
  }
}, { immediate: true })

function followRobot() {
  mode(false)
  following.value = !following.value
}

function goalText(robot) {
  if (isLastReported(robot)) return ''
  const mission = missionFor(robot)
  const route = routeFor(robot)
  const goals = route && !routesStale.value && !lastKnownProgress(route, mission) ? route.goals : []
  const nodes = robot.mapId === activeMap.value?.id ? index.value?.nodes : null
  return [mission?.steps[mission.currentStep]?.nodeId || goals[0], mission?.steps.at(-1)?.nodeId || goals.at(-1)]
    .flatMap(id => [id, nodes?.get(id)?.raw.name]).join('\n').toLowerCase()
}

const references = computed(() => routeReferences(compatibleRoutes.value))
function historicalRoute(route, robot) {
  return routesStale.value || stalePosition(robot) || lastKnownProgress(route, missionFor(robot))
}
const shared = computed(() => {
  const settings = layers.value
  if (!settings.sharedRoutes || !index.value || !settings.roads || routesStale.value ||
      !(settings.routes || settings.planned)) return null
  const active = new Set()
  for (const robot of positionedRobots.value) {
    const route = routeFor(robot)
    if (route && !historicalRoute(route, robot)) active.add(route)
  }
  if (active.size < 2) return null
  return sharedRouteSections(index.value, references.value, active, settings, selectedId.value)
})
function objectUsers(kind, id) {
  const rows = []
  for (const [route, roles] of references.value[kind].get(id) || []) {
    const robot = robots.byId.get(route.robotId)
    if (!robot || routeFor(robot) !== route) continue
    rows.push({
      id: robot.id, name: robot.name, missionId: route.missionId,
      stale: historicalRoute(route, robot), roles: [...roles].join(' · '),
    })
  }
  return rows
}
const isDragging = ref(false)
let dragStart = null

function startPan(e) {
  if (e.button === 0 && e.isPrimary) dragStart = { id: e.pointerId, x: e.clientX, y: e.clientY }
}
function pan(e) {
  if (e.pointerId !== dragStart?.id) return
  const dx = e.clientX - dragStart.x
  const dy = e.clientY - dragStart.y
  if (!isDragging.value) {
    if (Math.hypot(dx, dy) < 4) return
    stopWheel()
    locating.value = false
    dragStart.center = center.value
    isDragging.value = true
    following.value = false
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  cameraCenter.value = {
    x: dragStart.center.x - dx * perScreenPx.value,
    y: dragStart.center.y - dy * perScreenPx.value,
  }
}
function endPan(e) {
  if (e.pointerId !== dragStart?.id) return
  if (!fullscreen.value && inspecting.value && !isDragging.value && e.type === 'pointerup') inspectAt(e, layers.value)
  isDragging.value = false
  dragStart = null
}

function isWaiting(id) {
  return waiting.value?.has(id) || (legacyMode.value && id === selectedId.value && diagnosis.value.waitingForTraffic)
}

const markers = computed(() => positionedRobots.value.map(robot => {
  const { u, v } = worldToPixel(activeMap.value.meta, robot.x, robot.y, activeMap.value.height)
  return {
    flag: lastKnown(robot) ? 'Last known' : stalePosition(robot) ? 'Stale' : isWaiting(robot.id) ? 'Waiting' : '',
    id: robot.id, mapId: robot.mapId, robot, px: PADDING + u, py: PADDING + v,
    route: routeFor(robot),
    routeColor: routeColorFor(robot.id),
  }
}))
const selectedMarker = computed(() => markers.value.find(m => m.id === selectedId.value))
const selectedRoute = computed(() => routeFor(selected.value))

// A stale line must stop following the next MQTT pose.
watch(routesStale, stale => {
  staleStarts.clear()
  if (!stale || !legacyMode.value) return
  for (const marker of markers.value) {
    if (marker.route) staleStarts.set(marker.id, { x: marker.px, y: marker.py })
  }
}, { flush: 'sync' })

// Wait for the map and the existing fleet poll. Never select by a stored robot ID alone.
watchEffect(() => {
  const saved = resume.value
  const map = activeMap.value
  if (!saved || !map) return
  if (!compatibleFrame(saved.map, map)) {
    resume.value = null
    clearSelection()
    return
  }
  if (saved.robot && (!robots.lastPollAt || robots.lastPollError)) return
  resume.value = null
  fleetFilter.value = saved.group
  activity.value = saved.activity
  query.value = saved.query
  listOpen.value = saved.listOpen
  detailsOpen.value = saved.detailsOpen
  if (saved.map.version === map.version) {
    filters.value = saved.stationFilters
    if (saved.stationId) restoreStation(saved.stationId)
  }
  if (!saved.robot) return
  const robot = robots.byId.get(saved.robot.id)
  if (!sameViewRobot(saved.robot, robot)) return clearSelection()
  selectedId.value = robot.id
  following.value = saved.following && hasPosition(robot) && !stalePosition(robot)
})
const markersInDrawOrder = computed(() => selectedMarker.value
  ? [...markers.value.filter((m) => m.id !== selectedId.value), selectedMarker.value]
  : markers.value)

const labels = computed(() => {
  const stations = (activeMap.value?.stations || []).filter(s=>stationVisible(s,layers.value)).map(s => ({ x: PADDING + s.u, y: PADDING + s.v }))
  return labelLayout([...markersInDrawOrder.value].reverse(), stations, perScreenPx.value, robotSize.value.length, layers.value)
})

// The camera and the followed marker use opposite CSS translations of equal duration.
const smoothCamera = ref(false)
watch(() => following.value ? selectedMarker.value : null, (target, previous) => {
  smoothCamera.value = !!target && target.robot.track === previous?.robot.track
    && !stalePosition(target.robot)
  if (target && (target.px !== center.value.x || target.py !== center.value.y)) {
    cameraCenter.value = { x: target.px, y: target.py }
  }
})

// Узел карты → точка на картинке (как у дорог); узла нет — null
function position(id) {
  const node = index.value?.nodes.get(id)
  return node ? { x: PADDING + node.x, y: PADDING + node.y } : null
}

// Путь, который робот рассчитал сам (VDA visualization): метры карты → пиксели картинки
const robotPaths = computed(() => {
  if ((!layers.value.robotPath && !layers.value.intermediate) || !routesAllowed.value) return []
  const toPx = ({ x, y }) => {
    const { u, v } = worldToPixel(activeMap.value.meta, x, y, activeMap.value.height)
    return { x: PADDING + u, y: PADDING + v }
  }
  return markersInDrawOrder.value
    .filter(m => m.robot.path && !previousPaths.has(m.robot.path) && !stalePosition(m.robot))
    .map((m) => ({
      id: m.id,
      color: m.routeColor,
      planned: layers.value.robotPath && m.robot.path.planned.length > 1 ? toPolyline(m.robot.path.planned.map(toPx)) : '',
      intermediate: layers.value.intermediate && m.robot.path.intermediate.length > 1 ? toPolyline(m.robot.path.intermediate.map(toPx)) : '',
    }))
})

const directedEdges = computed(() => new Map((activeMap.value?.edges || []).map(edge => [edge.id, edge])))
function hasDirectedEdge(id, from, to) {
  const edge = directedEdges.value.get(id)
  return edge?.from === from && edge.to === to
}
const shapes = computed(() => new Map(compatibleRoutes.value.map(route => [route,
  route.control ? controlRouteGeometry(route, position, hasDirectedEdge) : routeGeometry(route, position)])))

const routeRobots = computed(() => {
  if (legacyMode.value) return markersInDrawOrder.value
  const entries = (fullscreen.value ? mapFleet.value : matchingFleet.value)
    .map(robot => ({ id: robot.id, robot, route: routeFor(robot), routeColor: routeColorFor(robot.id) }))
  const chosen = entries.findIndex(entry => entry.id === selectedId.value)
  if (chosen >= 0) entries.push(entries.splice(chosen, 1)[0])
  return entries
})

// Выбранный маршрут рисуется последним; неизвестные узлы образуют разрыв.
const routeLines = computed(() => {
  if (!showRobotRoutes.value) return []
  return routeRobots.value.filter(m => m.route && (layers.value.routeMode !== 'selected' || m.id === selectedId.value)).map(m => {
    const geometry = shapes.value.get(m.route)
    const historical = lastKnownProgress(m.route, missionFor(m.robot))
    const start = routesStale.value ? staleStarts.get(m.id) : { x: m.px, y: m.py }
    const selected = !fullscreen.value && m.id === selectedId.value
    const stale = historical || stalePosition(m.robot) || routesStale.value
    return {
      id: m.id, color: m.routeColor, selected, stale, control: !!m.route.control,
      opacity: (stale ? .42 : 1) * (layers.value.routeMode === 'highlight' && selectedRoute.value && !selected ? .28 : 1),
      released: geometry.releasedFrom(historical || stalePosition(m.robot) ? undefined : start),
      pending: geometry.pending || [], planned: geometry.planned, goals: geometry.goals, numbered: m.route.stepIndex >= 0,
      next: selected && !stale ? geometry.next : null,
      end: selected && !stale && layers.value.routes ? geometry.end : null,
    }
  })
})
</script>

<template>
  <div class="live" :class="{ monitoring: fullscreen }">
    <div class="toolbar">
      <h2 v-if="fullscreen" :title="activeMap?.name">{{ activeMap?.name }}</h2>
      <button v-else ref="rosterToggle" type="button" class="tool" aria-controls="live-map-robot-list"
              :aria-expanded="listOpen" @click="toggleList">
        <svg viewBox="0 0 18 18" width="16" height="16" stroke="currentColor" fill="none" aria-hidden="true">
          <rect x="1.5" y="2.5" width="15" height="13" rx="2"/><path d="M7 3v12M3 6h2m-2 3h2m-2 3h2" />
        </svg>
        Robots ({{ matchingFleet.length }})
      </button>
      <NSelect v-if="!fullscreen && mapOptions.length" class="map-picker" aria-label="Map" :value="selectedMapId"
               :options="mapOptions" size="small" @update:value="pickMap" />
      <RouterLink v-else-if="!fullscreen" to="/maps" class="map-picker">Maps</RouterLink>
      <NPopover v-if="!fullscreen && activeMap" v-model:show="versionOpen" trigger="click" placement="bottom-start">
        <template #trigger>
          <button type="button" class="version" :class="{ warning: mapNotice || !applicationReady }"
                  :title="checkedAt ? 'Last checked ' + checkedAt : 'Map version'"
                  :aria-expanded="versionOpen" :aria-label="'Map version ' + activeMap.version">v{{ activeMap.version }}</button>
        </template>
        <div class="version-info">
          <div>Displayed map · v{{ activeMap.version }}</div>
          <div v-if="version.published">Published in database · v{{ version.published.version }}</div>
          <template v-if="application.data && application.status === 'current'">
            <div>{{ applicationLabel(application) }}</div>
            <div v-if="application.data.activeRevision != null">Active revision · {{ application.data.activeRevision }}</div>
            <div>Inputs · {{ application.data.inputsAvailable ? 'Available' : 'Unavailable' }}</div>
            <div v-if="!application.data.robotConfirmationSupported">Robot map version confirmation unavailable</div>
          </template>
          <div v-else-if="application.data">{{ applicationLabel(application) }} · Last reported result</div>
          <div v-else-if="application.status === 'legacy'">Legacy map · application unverified</div>
          <div v-if="legacyMode">Limited traffic · route data only</div>
          <div v-else-if="controlStatus === 'ready'">Control traffic · revision {{ controlSnapshot.revision }}</div>
          <div v-if="checkedAt">Last checked {{ checkedAt }}</div>
          <NButton size="tiny" :disabled="!!version.busy" @click="versionOpen = false; checkMap(); checkApplication(); trafficFeed.retry()">Check now</NButton>
        </div>
      </NPopover>
      <FleetStatusCounters :by-state="counts" :fleet-ready="!!robots.lastPollAt" :read-only="fullscreen"
                           :alarm-count="alarms.hasLoaded ? counts.WITH_ALARMS : null"
                           :waiting-count="waiting ? counts.WAITING : null" :selected="fleetFilter" @select="selectFleetFilter" />
      <AppClock v-if="fullscreen" />
      <MapLayers v-else v-model="preferences" v-model:profile="profile" />
      <button v-if="!fullscreen" ref="detailsToggle" class="tool details-toggle" type="button" aria-label="Robot details"
              :aria-expanded="detailsOpen && !item" aria-controls="live-map-robot-details" @click="detailsOpen = !!item || !detailsOpen; mode(false)">
        <span>Robot details</span>
        <svg viewBox="0 0 18 18" width="16" height="16" stroke="currentColor" fill="none" aria-hidden="true">
          <rect x="1.5" y="2.5" width="15" height="13" rx="2"/><path d="M11 3v12" />
        </svg>
      </button>
    </div>

    <div class="workspace">
      <LiveRobotList v-show="listOpen && !fullscreen" :robots="roster" :selected-id="selectedId" :unknown="unknown"
                     :attention="attention"
                     :alarm-summaries="alarmFilter ? alarms.activeByRobot : null" :alarms-stale="alarmsStale"
                     v-model:filter="activity" v-model:query="query" :stale-states="staleStates" :stale-ids="staleIds"
                     :empty-message="rosterEmptyMessage" @select="selectRobot" @close="toggleList(); rosterToggle.focus()" />
      <div class="canvas">
        <svg ref="svgRef" class="map" :class="{dragging: isDragging, inspecting: inspecting && !fullscreen}" :viewBox="viewBox"
             @keydown.esc="!inspecting && detailsOpen && closeDetails()" @wheel.prevent="wheelZoom"
             @pointerdown="startPan" @pointermove="pan" @pointerup="endPan" @pointercancel="endPan"
             @lostpointercapture.self="endPan" @pointerleave="!isDragging && endPan($event)">
          <defs>
            <!-- Map the grayscale floor plan to the same muted tones as the navigation grid. -->
            <filter id="floor-tones" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">
              <feComponentTransfer>
                <feFuncR type="table" :tableValues="isDark ? '.52 .15' : '.41 .97'" />
                <feFuncG type="table" :tableValues="isDark ? '.59 .19' : '.49 .98'" />
                <feFuncB type="table" :tableValues="isDark ? '.67 .25' : '.57 .995'" />
              </feComponentTransfer>
            </filter>
          </defs>
          <defs v-if="grid && layers.grid">
            <pattern id="live-map-grid" patternUnits="userSpaceOnUse" :x="PADDING" :y="PADDING"
                     :width="grid.size" :height="grid.size" viewBox="0 0 100 100">
              <path d="M0 20H100M0 40H100M0 60H100M0 80H100M20 0V100M40 0V100M60 0V100M80 0V100"
                    fill="none" stroke="var(--ui-border)" stroke-opacity=".28" :stroke-width="75 / grid.screen" />
              <path d="M100 0H0V100" fill="none" stroke="var(--ui-border)" stroke-opacity=".68" :stroke-width="200 / grid.screen" />
            </pattern>
          </defs>
          <g ref="mapPlane" :class="{tracking: smoothCamera && following, locating: highlight && locating}"
             @transitionend.self="locating = false" :style="{transform: `translate(${-center.x}px, ${-center.y}px)`}">
            <image v-if="layers.background && activeMap?.pgmDataUrl" :href="activeMap.pgmDataUrl"
                   :x="PADDING" :y="PADDING" :width="activeMap.width" :height="activeMap.height"
                   preserveAspectRatio="none" filter="url(#floor-tones)" />
            <rect v-if="grid && layers.grid" :x="viewport.x - grid.size" :y="viewport.y - grid.size"
                  :width="viewport.width + 2 * grid.size" :height="viewport.height + 2 * grid.size" fill="url(#live-map-grid)" />
            <MapNetwork v-if="activeMap" :map="activeMap" :layers="layers" :unit="perScreenPx" :padding="PADDING" />
            <TrafficReservations v-if="controlContours.length" :shapes="controlContours" :stale="routesStale" />
            <g v-if="highlight && !fullscreen" class="object-focus" :transform="`translate(${PADDING} ${PADDING})`" pointer-events="none">
              <path v-if="highlight.road" :d="highlight.road.d" stroke-width="13" stroke-opacity=".5" stroke-linecap="round" vector-effect="non-scaling-stroke" />
              <polygon v-else-if="highlight.poly" :points="highlight.poly.map(p => p.x+','+p.y).join(' ')" stroke-width="3" vector-effect="non-scaling-stroke" />
              <circle v-else :cx="highlight.x" :cy="highlight.y" :r="16 * perScreenPx" stroke-width="2" vector-effect="non-scaling-stroke" />
            </g>
            <SharedRoutes v-if="shared" :sections="shared" :unit="perScreenPx" :transform="`translate(${PADDING} ${PADDING})`" />
            <!-- Собственная траектория робота находится под маршрутом FMS. -->
            <g v-for="p in robotPaths" :key="'path-' + p.id" class="robot-trajectory" :data-robot-id="p.id"
               :stroke="p.color" fill="none" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"
               :opacity="selectedId && p.id !== selectedId ? 0.45 : 0.8">
              <polyline v-if="p.planned" :points="p.planned" stroke-width="1.6" stroke-dasharray="0.5 4"
                        vector-effect="non-scaling-stroke" />
              <polyline v-if="p.intermediate" :points="p.intermediate" stroke-width="1.8" stroke-dasharray="7 3 0.5 3"
                        vector-effect="non-scaling-stroke" />
            </g>

            <g fill="none" stroke-linecap="round" stroke-linejoin="round" pointer-events="none">
              <g v-for="r in routeLines" :key="r.id" class="fleet-route" :data-robot-id="r.id" :stroke="r.color"
                 :opacity="r.opacity">
                <template v-if="layers.routes">
                  <polyline v-for="(points, i) in r.released" :key="i" class="route-released" :points="points"
                            :stroke-width="r.selected ? 4.5 : 3" vector-effect="non-scaling-stroke" />
                  <polyline v-for="(points, i) in r.pending" :key="'pending-' + i" class="route-pending" :points="points"
                            :stroke-width="r.selected ? 4.5 : 3" stroke-dasharray="8 4" vector-effect="non-scaling-stroke" />
                  <rect v-if="r.end && (r.control || !layers.goals || (r.end.id !== r.next?.id && !r.goals.some(g => g.id === r.end.id)))"
                        class="route-released-end" :data-node="r.end.id" :data-sequence-id="r.end.sequenceId"
                        :transform="`translate(${r.end.x} ${r.end.y}) scale(${perScreenPx})`"
                        x="-5" y="-5" width="10" height="10" rx="1" stroke-width="2" fill="var(--ui-surface)">
                    <title>{{ r.control ? 'Confirmed end' : 'Released end' }} · {{ r.end.id }}</title>
                  </rect>
                </template>
                <template v-if="layers.planned">
                  <polyline v-for="(points, i) in r.planned" :key="i" class="route-planned" :points="points"
                            :stroke-width="r.control ? 1.8 : r.selected ? 3.2 : 2.4" :stroke-opacity="r.control ? .63 : 1"
                            stroke-dasharray="6 5" vector-effect="non-scaling-stroke" />
                </template>
              </g>
            </g>

            <g v-if="layers.goals" pointer-events="none">
              <g v-for="r in routeLines" :key="r.id" :stroke="r.color" :opacity="r.opacity">
                <circle v-if="r.next" class="route-next" :class="{pending:r.next.pending, 'route-released-end': !r.control && r.end?.id === r.next.id}"
                        :data-node="r.next.id" :data-sequence-id="r.next.sequenceId"
                        :cx="r.next.x" :cy="r.next.y" :r="4 * perScreenPx" stroke-width="2"
                        vector-effect="non-scaling-stroke" fill="var(--ui-surface)" />
                <g v-for="(goal, index) in r.goals" :key="index" class="route-goal" :data-node="goal.id"
                   :class="{'route-released-end': !r.control && r.end?.id === goal.id && r.next?.id !== goal.id}"
                   :transform="`translate(${goal.x} ${goal.y}) scale(${perScreenPx})`"
                   fill="none" :stroke-width="r.selected ? 2 : 1.5">
                  <circle v-if="r.selected && goal.current" class="current-goal" r="10" />
                  <rect v-if="goal.final" class="final-goal" x="-6" y="-6" width="12" height="12" rx="1.5" transform="rotate(45)" />
                  <circle v-else r="4" />
                </g>
              </g>
            </g>

            <RobotMarker v-for="m in markersInDrawOrder" :key="m.robot.track" :robot="m.robot"
                         :x="m.px" :y="m.py" :unit="perScreenPx" :length="robotSize.length"
                         :read-only="fullscreen" :selected="!fullscreen && m.id === selectedId" :stale="stalePosition(m.robot)"
                         :state-stale="isLastReported(m.robot)" :alarm="alarms.activeByRobot.get(m.id)" :alarms-stale="alarmsStale"
                         :flag="m.flag" :names="layers.robotLabels"
                         :name-at="labels.get(m.id).nameAt" :mission-at="labels.get(m.id).missionAt"
                         @select="!fullscreen && selectRobot($event)" />
            <g v-if="layers.goals" pointer-events="none">
              <template v-for="r in routeLines" :key="r.id">
                <g v-if="r.selected && !r.stale && r.numbered">
                  <g v-for="goal in r.goals" :key="goal.id" class="step-number"
                     :transform="`translate(${goal.x} ${goal.y}) scale(${perScreenPx}) translate(14 -25)`">
                    <rect :width="goal.label.length * 6.5 + 13" height="19" rx="5" :stroke="r.color"
                          :fill="goal.current ? 'var(--ui-primary)' : 'var(--ui-surface)'"/>
                    <text x="6" y="13.5" :fill="goal.current ? 'var(--ui-on-primary)' : 'var(--ui-text)'">{{ goal.label }}</text>
                  </g>
                </g>
              </template>
            </g>
          </g>
        </svg>
        <div v-if="!activeMap" class="empty" role="status">
          <template v-if="version.error">
            {{ selectedMapId ? 'Map ' + selectedMapId + ' is unavailable.' : 'Map list unavailable.' }}
            <NButton size="small" :disabled="!!version.busy" @click="retryMap">Retry</NButton>
          </template>
          <span v-else-if="selectedMapId || version.busy">Loading the map…</span>
          <span v-else>No maps in FMS</span>
        </div>
        <div class="notices" role="status">
          <div v-if="mapNotice" class="map-notice">
            {{ mapNotice }}
            <small v-if="!routesAllowed">{{ positionsAllowed ? 'Routes hidden' : 'Live overlays hidden' }}</small>
            <button v-if="needsReload && version.error !== 'changed'" :disabled="!!version.busy"
                    @click="reloadMap">{{ version.busy === 'reload' ? 'Reloading…' : 'Reload map' }}</button>
            <button v-else :disabled="!!version.busy" @click="checkMap">Check again</button>
          </div>
          <div v-if="applicationNotice" class="application-notice">
            {{ applicationNotice }}
            <small v-if="!applicationReady">Live overlays hidden</small>
            <button v-if="application.error" @click="checkApplication">Check application</button>
          </div>
          <span v-if="missingPoint">{{ missingPoint }} is not on the published map</span>
          <span v-if="trafficFailed">Waiting count unavailable</span>
          <span v-if="routeNotice">{{ routeNotice }}</span>
          <span v-if="activeMap && legacyMode && (profile === 'Traffic' || controlFeed.status === 'legacy')">Limited traffic · route data only</span>
          <span v-if="profile === 'Traffic' && !legacyMode && showRobotRoutes && controlSnapshot"
                class="traffic-legend">Confirmed · <i>Pending confirmation</i> · <small>Planned</small></span>
          <span v-if="attention?.unavailable && !listOpen">Robot updates unavailable</span>
          <span v-else-if="robots.lastPollError && !attention">{{ robots.lastPollAt ? 'Showing last known fleet counts.' : 'Fleet counts unavailable.' }}</span>
          <span v-if="alarmsStale">{{ alarms.hasLoaded ? 'Last known alarms · ' + formatEventTime(alarms.checkedAt) : 'Alarm count unavailable.' }}</span>
          <span v-if="following && selectedMarker">{{ selectedPositionStale ? 'Last known position' : 'Following' }} · {{ selectedId }}</span>
          <span v-if="!fullscreen && activity !== 'all' && !listOpen">{{ attention ? 'Needs attention' : 'Activity filter applied' }}</span>
          <span v-if="!fullscreen && search && !listOpen">Robot search applied</span>
          <span v-if="!fullscreen && inspecting && !item">Select a point, station, road or zone</span>
        </div>
        <MapLookup v-if="index && !fullscreen" :key="activeMap.id" v-model:open="lookupOpen" v-model:filters="filters"
                   :index="index" :inspecting="inspecting" :stations="activeMap.stations"
                   :visits="stationVisits" :status="stationStatus" @mode="mode" @pick="pick" />
        <MapTools v-if="activeMap" :grid="layers.grid ? grid : null" :fullscreen="fullscreen" @fullscreen="toggleFullscreen"
                  :plane="mapPlane" :map="activeMap" :padding="PADDING" :viewport="viewport"
                  :following="following && !!selectedMarker && !selectedPositionStale" :can-follow="!!selectedMarker && !selectedPositionStale"
                  @zoom="changeZoom" @fit="zoomReset" @center="centerMap" @follow="followRobot" @reset="resetView" />
      </div>
      <MapInspector v-if="item" v-show="!fullscreen" :item="item" :map="activeMap" :index="index" :hits="hits" :users="objectUsers" :visits="visits"
                    :status="routesStale ? 'stale' : routeStatus" :reservations="inspectedReservations"
                    @close="mode(false)" @select="pick" @robot="selectRobot" />
      <aside v-else-if="detailsOpen" v-show="!fullscreen" id="live-map-robot-details" aria-label="Robot details" @keydown.esc="closeDetails">
        <div class="detail-title">
          <h2>{{ selectedId || 'Robot details' }}</h2>
          <button type="button" class="tool" aria-label="Hide robot details" @click="closeDetails">×</button>
        </div>
        <RobotDetails v-if="selected" :key="selectedId" :robot="selected" :route="selectedRoute"
                      :attention="attention?.issues.get(selectedId)"
                      :snapshot="diagnosticMission" :diagnosis="diagnosis"
                      :positioned="hasPosition(selected)" :stale="lastReported" :control-report="selectedTraffic"
                      :map="(routesAllowed || controlSnapshot) ? activeMap : null" :nodes="(routesAllowed || controlSnapshot) ? index?.nodes : null"
                      @locate="locate" @robot="selectRobot"
                      :routes-stale="routesStale || lastKnownProgress(selectedRoute, diagnosticMission.mission)"
                      :next-mission="!routesStale && !lastReported ? nextFor(selectedRoute) : null" />
        <p v-else role="status" class="p-4 text-(color:--ui-muted)">
          <template v-if="!selectedId">Select a robot on the map or in the list.</template>
          <template v-else-if="robots.lastPollError">Robot data is unavailable. Reconnecting…</template>
          <template v-else-if="!robots.lastPollAt">Loading robot…</template>
          <template v-else>Robot {{ selectedId }} is no longer in the fleet.</template>
        </p>
      </aside>
    </div>
    <MonitoringAlarms v-if="fullscreen" :map-id="selectedMapId" :fleet="mapFleet"
                      :ready="!!robots.lastPollAt" :stale="alarmsStale || !!robots.lastPollError" />
  </div>
</template>

<style scoped>
.live { height: 100%; display: flex; flex-direction: column; font-size: 13px; line-height: 1.5; }
.toolbar, .detail-title, .tool { display: flex; align-items: center; gap: 7px; }
.toolbar, .detail-title { background: var(--ui-surface); border-bottom: 1px solid var(--ui-border); }
.toolbar { padding: 6px 10px; }
.monitoring .toolbar { padding-block: 4px; }
.monitoring h2 {
  flex: none; max-width: 24%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 15px; font-weight: 500; padding-inline: 5px 12px; border-right: 1px solid var(--ui-border);
}
.monitoring .clock { color: var(--ui-text); border-color: var(--ui-border); margin-left: auto; }
.monitoring :deep(.robot-marker) { pointer-events: none; }
.monitoring .notices { right: 10px; }
.tool, .toolbar :deep(.layers) {
  flex: none;
  padding: 0 9px;
  height: 30px;
  border: 1px solid var(--ui-border);
  border-radius: 4px;
  cursor: pointer;
}
.tool:hover, .toolbar :deep(.layers:hover), .tool[aria-expanded=true] { background: var(--ui-hover); }
.map-picker { flex: 0 1 210px; min-width: 125px; color: var(--ui-link); }
.version { flex: none; padding: 4px 6px; border-radius: 4px; color: var(--ui-muted); font-variant-numeric: tabular-nums; cursor: pointer; }
.version:hover, .version:focus-visible { background: var(--ui-hover); color: var(--ui-text); }
.version.warning { box-shadow: inset 0 -2px var(--color-accent); }
.version-info { display: grid; justify-items: start; gap: 4px; font-size: 13px; }
.version-info button { margin-top: 4px; }
.fleet-counters { flex: 1 1 auto; }
.workspace { display: flex; flex: 1; min-height: 0; position: relative; }
#live-map-robot-list { flex: 0 0 236px; }
.canvas { container-type: size; position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.map { width: 100%; height: 100%; touch-action: none; user-select: none; cursor: grab; }
.route-next.pending { stroke-dasharray: 3 2; }
.map.inspecting { cursor: crosshair; }
.inspecting :deep(.robot-marker) { pointer-events: none; }
.object-focus { stroke: var(--ui-link); fill: var(--ui-link); fill-opacity: .12; }
.step-number { font-size: 12px; font-variant-numeric: tabular-nums; }
.route-pending { stroke: light-dark(#a26926, #dca35f); }
.traffic-legend i { font-style: normal; color: light-dark(#8a5412, #edb16d); }
.traffic-legend small { color: var(--ui-muted); font-size: inherit; }
.map.dragging { cursor: grabbing; }
.empty { position: absolute; inset: 0; display: flex; justify-content: center; align-items: center; gap: 12px; color: var(--ui-muted); }
.notices {
  position: absolute;
  top: 10px;
  left: 10px;
  right: 180px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  pointer-events: none;
}
.notices span { background: var(--ui-surface); border: 1px solid var(--ui-border); color: var(--ui-muted); padding: 3px 8px; border-radius: 4px; font-size: 12px; }
:is(.map-notice, .application-notice) {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px;
  background: var(--ui-surface); border: 1px solid var(--ui-border); border-left: 3px solid var(--color-accent);
  padding: 4px 9px; border-radius: 4px; font-size: 12px; pointer-events: auto;
}
:is(.map-notice, .application-notice) small { color: var(--ui-muted); font-size: inherit; }
:is(.map-notice, .application-notice) button { color: var(--ui-link); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
:is(.map-notice, .application-notice) button:disabled { opacity: .65; cursor: default; }
@container (max-width: 460px) { .notices { top: 52px; right: 10px; } }
#live-map-robot-details, .inspector {
  flex: 0 0 clamp(268px, 22vw, 322px);
  background: var(--ui-surface);
  border-left: 1px solid var(--ui-border);
  overflow: auto;
  overflow-wrap: anywhere;
}
.detail-title { position: sticky; top: 0; justify-content: space-between; padding: 6px 8px 6px 15px; }
.detail-title button { font-size: 19px; border: 0; }
.detail-title h2 { font-size: 15px; font-weight: 500; }
@media (prefers-reduced-motion: no-preference) {
  .tracking { transition: transform 190ms linear; }
  .locating { transition: transform 260ms ease-out; }
}
@media (max-width: 1180px) {
  .monitoring h2 { max-width: 68%; border-right: 0; }
  .toolbar { flex-wrap: wrap; }
  .fleet-counters { order: 1; flex: 1 0 100%; }
  .version { margin-right: auto; }
}
@media (max-width: 960px) {
  #live-map-robot-list { position: absolute; z-index: 1; inset: 0 auto 0 0; width: min(250px, 85vw); }
}
@media (max-width: 760px) {
  .workspace { flex-direction: column; }
  #live-map-robot-details, .inspector { flex: 0 0 43%; border-left: none; border-top: 1px solid var(--ui-border); }
  .details-toggle span, .toolbar > button:first-child svg { display: none; }
  .toolbar { padding: 4px 6px; gap: 4px; }
  .map-picker { flex: 1; min-width: 70px; }
  .tool, .toolbar :deep(.layers) { padding: 0 6px; }
}
</style>
