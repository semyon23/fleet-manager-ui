<script setup>
import { computed } from 'vue'
import { measure, names } from '../../lib/factsheet'
import { formatEventTime } from '../../lib/journal'
import RobotOutline from './RobotOutline.vue'

const props = defineProps({ data: Object, robot: Object })
const type = computed(() => props.data.typeSpecification)
const physical = computed(() => props.data.physicalParameters)
const loads = computed(() => props.data.loadSpecification)
const software = computed(() => props.data.mobileRobotConfiguration.versions?.find(v => v.key === 'softwareVersion')?.value)
</script>

<template>
  <div class="specs">
    <section>
      <h3>Identification</h3>
      <dl>
        <dt>Manufacturer</dt><dd>{{ robot.manufacturer }}</dd>
        <dt>Series</dt><dd>{{ type.seriesName || '—' }}</dd>
        <dt>Serial number</dt><dd>{{ robot.serialNumber }}</dd>
        <dt>Robot class</dt><dd>{{ type.mobileRobotClass || '—' }}</dd>
        <dt>Kinematics</dt><dd>{{ type.mobileRobotKinematics || '—' }}</dd>
        <dt>Software version</dt><dd>{{ software || '—' }}</dd>
        <dt>VDA 5050 version</dt><dd>{{ data.version || '—' }}</dd>
        <dt>Registered</dt><dd>{{ robot.createdAt ? formatEventTime(robot.createdAt) : '—' }}</dd>
      </dl>
      <p v-if="type.seriesDescription">{{ type.seriesDescription }}</p>
    </section>
    <section>
      <h3>Geometry</h3>
      <RobotOutline :data="data" />
      <dl>
        <dt>Length / width</dt><dd>{{ measure(physical.length, 'm') }} / {{ measure(physical.width, 'm') }}</dd>
        <dt>Min / max height</dt><dd>{{ measure(physical.minimumHeight, 'm') }} / {{ measure(physical.maximumHeight, 'm') }}</dd>
      </dl>
    </section>
    <section>
      <h3>Motion</h3>
      <dl>
        <dt>Minimum speed</dt><dd>{{ measure(physical.minimumSpeed, 'm/s') }}</dd>
        <dt>Maximum speed</dt><dd>{{ measure(physical.maximumSpeed, 'm/s') }}</dd>
        <dt>Max angular speed</dt><dd>{{ measure(physical.maximumAngularSpeed, 'rad/s') }}</dd>
        <dt>Max acceleration</dt><dd>{{ measure(physical.maximumAcceleration, 'm/s²') }}</dd>
        <dt>Max deceleration</dt><dd>{{ measure(physical.maximumDeceleration, 'm/s²') }}</dd>
        <dt>Localization</dt><dd>{{ names(type.localizationTypes) }}</dd>
        <dt>Navigation</dt><dd>{{ names(type.navigationTypes) }}</dd>
      </dl>
    </section>
    <section>
      <h3>Load handling</h3>
      <dl>
        <dt>Payload capacity</dt><dd>{{ measure(type.maximumLoadMass, 'kg') }}</dd>
        <dt>Load positions</dt>
        <dd>{{ loads.loadPositions?.length ?? '—' }}<template v-if="loads.loadPositions?.length"> · {{ names(loads.loadPositions) }}</template></dd>
      </dl>
      <details v-for="(set, i) in loads.loadSets" :key="i" :open="loads.loadSets.length === 1">
        <summary>{{ set.loadType || 'Load' }} · {{ set.setName || i + 1 }}</summary>
        <dl>
          <dt>Maximum weight</dt><dd>{{ measure(set.maximumWeight, 'kg') }}</dd>
          <dt>Positions</dt><dd>{{ names(set.loadPositions ?? loads.loadPositions) }}</dd>
          <dt>Pick / drop time</dt><dd>{{ measure(set.pickTime, 's') }} / {{ measure(set.dropTime, 's') }}</dd>
          <template v-if="set.loadDimensions?.length != null || set.loadDimensions?.width != null || set.loadDimensions?.height != null">
            <dt>Load L × W × H</dt><dd>{{ ['length', 'width', 'height'].map(k => measure(set.loadDimensions[k], 'm')).join(' × ') }}</dd>
          </template>
        </dl>
      </details>
    </section>
  </div>
</template>

<style scoped>
.specs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 28px; }
h3 { font-weight: 500; border-bottom: 1px solid var(--ui-border); padding-bottom: 6px; margin-bottom: 10px; }
dl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 5px 8px; margin-top: 7px; }
dt, p { color: var(--ui-muted); }
dd { text-align: right; font-variant-numeric: tabular-nums; }
details, p { margin-top: 8px; }
summary { color: var(--ui-link); cursor: pointer; }
@media (max-width: 720px) { .specs { grid-template-columns: minmax(0, 1fr); } }
</style>
