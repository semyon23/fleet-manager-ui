<script setup>
import { computed } from 'vue'
import { mapRoads } from '../../lib/liveMap'
import MapZones from '../MapZones.vue'
import { stationMeta, stationVisible, stationLabels } from '../../lib/stations'
import StationSymbol from '../StationSymbol.vue'
import StationGeometry from '../StationGeometry.vue'

const props = defineProps({
  map: { type: Object, required: true },
  layers: { type: Object, required: true },
  unit: { type: Number, required: true },
  padding: { type: Number, required: true },
})

const roads = computed(() => mapRoads(props.map, props.padding))
// mapRoads has already merged opposite directions and parallel edges.
const junctions = computed(() => {
  const degree = new Map()
  for (const { from, to } of roads.value) {
    for (const id of [from, to]) degree.set(id, (degree.get(id) || 0) + 1)
  }
  return new Set([...degree].filter(([, count]) => count >= 3).map(([id]) => id))
})
const surface = computed(() => roads.value.map(r => r.d).join(' '))
const stations = computed(() => (props.map.stations || []).filter(s=>stationVisible(s,props.layers)))
const names = computed(()=>stationLabels(stations.value,props.unit))
const at = point => `translate(${props.padding + point.u} ${props.padding + point.v}) scale(${props.unit})`
const arrows = computed(() => roads.value.map(road => {
  const length = road.length / props.unit
  const count = length < (road.twoWay ? 32 : 22) ? 0 : Math.min(12, Math.max(1, Math.floor(length / 110)))
  return { ...road, count, spacing: length / (count + 1) }
}).filter(road => road.count))
</script>

<template>
  <g class="network">
    <MapZones :zones="map.zones || []" :layers="layers" :unit="unit" pattern="live-zone-hatch"
      :transform="'translate('+padding+' '+padding+')'"/>
    <g v-if="layers.roads" stroke-linecap="round" fill="none">
      <!-- Draw all borders first so that road junctions stay open. -->
      <path v-for="road in roads" :key="road.id" :d="road.d" class="map-road" :data-two-way="road.twoWay"
            stroke="var(--edge)" stroke-width="10" vector-effect="non-scaling-stroke" />
      <path :d="surface" stroke="var(--lane)" stroke-width="8" vector-effect="non-scaling-stroke" />
      <g v-for="road in arrows" :key="road.id"
         :transform="`translate(${road.x} ${road.y}) rotate(${road.angle}) scale(${unit})`">
        <path v-for="i in road.count" :key="i" class="road-direction" :transform="`translate(${i * road.spacing} 0)`"
              :d="road.twoWay ? 'M-2-2.4 -5 0 -2 2.4M2-2.4 5 0 2 2.4' : 'M-2-2.6 1.5 0 -2 2.6'"
              stroke="var(--arrow)" stroke-width="1.5" stroke-linejoin="round" />
      </g>
      <g v-for="node in map.waypoints" :key="node.id" :transform="at(node)">
        <circle v-if="junctions.has(node.id)" class="map-junction" r="4.6" stroke-width="1.6"
                stroke="var(--arrow)" fill="var(--lane)" />
        <circle class="map-waypoint" r="2.1" fill="var(--node)" />
        <text v-if="layers.nodeLabels" y="-9">{{ node.name || node.id }}</text>
      </g>
    </g>
    <g :transform="'translate('+padding+' '+padding+')'">
      <StationGeometry :stations="stations" :waypoints="map.waypoints" :links="layers.interactions" :unit="unit" :resolution="map.meta.resolution"/>
    </g>
    <g>
      <g v-for="s in stations" :key="s.id" class="station" :transform="at(s)">
        <title>{{ stationMeta(s).label }} · {{ s.name || s.id }}</title>
        <StationSymbol :meta="stationMeta(s)"/>
        <text v-if="layers.stationLabels && names.has(s.id)" y="22">{{ s.name || s.id }}</text>
      </g>
    </g>
  </g>
</template>

<style scoped>
.network {
  --edge: light-dark(#b2bbc4, #53616e);
  --lane: light-dark(#dce2e7, #3c4855);
  --arrow: light-dark(#586878, #b0bfce);
  --node: light-dark(#718294, #90a2b3);
}
text {
  fill: var(--ui-text);
  text-anchor: middle;
  font: 11px var(--font-sans);
  paint-order: stroke;
  stroke: var(--ui-canvas);
  stroke-width: 2.5;
  stroke-linejoin: round;
}
</style>
