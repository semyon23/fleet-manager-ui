<script setup>
import { computed } from 'vue'
import { mapRoads } from '../../lib/liveMap'
import { zoneTypeMeta } from '../../lib/vda5050'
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
const surface = computed(() => roads.value.map(r => r.d).join(' '))
const zones = computed(() => (props.map.zones || []).map(zone => {
  const meta = zoneTypeMeta(zone.type)
  const speed = zone.type === 'SPEED_LIMIT' && Number.isFinite(zone.maximumSpeed)
  const restriction = speed ? zone.maximumSpeed + ' m/s' : meta.label
  const mid = key => props.padding + zone.vertices.reduce((sum, p) => sum + p[key], 0) / zone.vertices.length
  return {
    id: zone.id, color: meta.color, x: mid('u'), y: mid('v'),
    label: zone.name ? zone.name + ' · ' + restriction : restriction,
    points: zone.vertices.map(p => [props.padding + p.u, props.padding + p.v].join(',')).join(' '),
  }
}))
const stations = computed(() => (props.map.stations || []).filter(s=>stationVisible(s,props.layers)))
const names = computed(()=>stationLabels(stations.value,props.unit))
const at = point => `translate(${props.padding + point.u} ${props.padding + point.v}) scale(${props.unit})`
const arrows = computed(() => roads.value.map(road => {
  const length = road.length / props.unit
  const count = length < (road.twoWay ? 32 : 22) ? 0 : Math.min(12, Math.max(1, Math.floor(length / 110)))
  return { ...road, count, spacing: length / (count + 1) }
}))
</script>

<template>
  <g class="network">
    <g v-if="layers.zones">
      <g v-for="z in zones" :key="z.id">
        <polygon class="map-zone" :points="z.points" :fill="z.color" fill-opacity=".09" :stroke="z.color"
                 stroke-opacity=".8" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" />
        <text :transform="`translate(${z.x} ${z.y}) scale(${unit})`">{{ z.label }}</text>
      </g>
    </g>
    <g v-if="layers.roads" stroke-linecap="round" fill="none">
      <!-- Draw all borders first so that road junctions stay open. -->
      <path v-for="road in roads" :key="road.id" :d="road.d" class="map-road" :data-two-way="road.twoWay"
            stroke="var(--edge)" stroke-width="10" vector-effect="non-scaling-stroke" />
      <path :d="surface" stroke="var(--lane)" stroke-width="8" vector-effect="non-scaling-stroke" />
      <g v-for="road in arrows" :key="road.id"
         :transform="`translate(${road.x} ${road.y}) rotate(${road.angle}) scale(${unit})`">
        <path v-for="i in road.count" :key="i" class="road-direction" :transform="`translate(${i * road.spacing} 0)`"
              :d="road.twoWay ? 'M-4-2.6 -7 0 -4 2.6M4-2.6 7 0 4 2.6' : 'M-2-2.6 1 0 -2 2.6'"
              stroke="var(--arrow)" stroke-width="1.35" />
      </g>
      <g v-for="node in map.waypoints" :key="node.id" :transform="at(node)">
        <circle class="map-waypoint" r="3.1" fill="var(--node)" />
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
  --edge: light-dark(#a6bacf, #48627d);
  --lane: light-dark(#d5e0ec, #385069);
  --arrow: light-dark(#48617c, #b1c9e2);
  --node: light-dark(#547698, #8cb1d5);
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
