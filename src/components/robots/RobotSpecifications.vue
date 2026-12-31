<script setup>
import { computed } from 'vue'
import { measure, names, pair, range, reportedText } from '../../lib/factsheet'
import { formatEventTime } from '../../lib/journal'
import RobotOutline from './RobotOutline.vue'
import RobotLoadHandling from './RobotLoadHandling.vue'

const props = defineProps({ data: Object, robot: Object })
const type = computed(() => props.data.typeSpecification)
const physical = computed(() => props.data.physicalParameters)
const software = computed(() => props.data.mobileRobotConfiguration.versions?.find(v => v.key === 'softwareVersion')?.value)
</script>

<template>
  <div class="specs">
    <section>
      <h3>Identification</h3>
      <dl>
        <dt>Manufacturer</dt><dd>{{ reportedText(data.manufacturer) }}</dd>
        <dt>Series</dt><dd>{{ reportedText(type.seriesName) }}</dd>
        <dt>Serial number</dt><dd>{{ reportedText(data.serialNumber) }}</dd>
        <dt>Robot class</dt><dd>{{ reportedText(type.mobileRobotClass) }}</dd>
        <dt>Kinematics</dt><dd>{{ reportedText(type.mobileRobotKinematics) }}</dd>
        <dt>Software version</dt><dd>{{ reportedText(software) }}</dd>
        <dt>VDA 5050 version</dt><dd>{{ reportedText(data.version) }}</dd>
        <dt>Registered</dt><dd>{{ robot.createdAt ? formatEventTime(robot.createdAt) : '—' }}</dd>
      </dl>
      <p v-if="type.seriesDescription">{{ type.seriesDescription }}</p>
    </section>
    <section>
      <h3>Geometry</h3>
      <RobotOutline :data="data" />
      <dl>
        <dt>Length / width</dt><dd>{{ pair(physical.length, physical.width, 'm') }}</dd>
        <dt>Height</dt><dd>{{ range(physical.minimumHeight, physical.maximumHeight, 'm') }}</dd>
      </dl>
    </section>
    <RobotLoadHandling class="full" :capacity="type.maximumLoadMass" :loads="data.loadSpecification" />
    <section class="full">
      <h3>Robot motion</h3>
      <div class="columns">
        <dl>
          <dt>Speed</dt><dd>{{ range(physical.minimumSpeed, physical.maximumSpeed, 'm/s') }}</dd>
          <dt>Angular speed</dt><dd>{{ range(physical.minimumAngularSpeed, physical.maximumAngularSpeed, 'rad/s') }}</dd>
          <dt>Localization</dt><dd>{{ names(type.localizationTypes) }}</dd>
        </dl>
        <dl>
          <dt>Max acceleration</dt><dd>{{ measure(physical.maximumAcceleration, 'm/s²') }}</dd>
          <dt>Max deceleration</dt><dd>{{ measure(physical.maximumDeceleration, 'm/s²') }}</dd>
          <dt>Navigation</dt><dd>{{ names(type.navigationTypes) }}</dd>
        </dl>
      </div>
    </section>
  </div>
</template>

<style scoped>
.specs, .columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 28px; }
.full { grid-column: 1 / -1; }
h3 { font-weight: 500; border-bottom: 1px solid var(--ui-border); padding-bottom: 6px; margin-bottom: 10px; }
dl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 5px 8px; margin-top: 7px; }
dt, p { color: var(--ui-muted); }
dd { text-align: right; font-variant-numeric: tabular-nums; }
p { margin-top: 8px; }
@media (max-width: 720px) { .specs, .columns { grid-template-columns: minmax(0, 1fr); } }
</style>
