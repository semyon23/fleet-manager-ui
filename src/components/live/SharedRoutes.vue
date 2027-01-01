<script setup>
defineProps({ sections: Object, unit: Number })
</script>

<template>
  <g class="shared-routes" fill="none" pointer-events="none">
    <path v-for="{ road, opposite, planned } in sections.roads" :key="road.id"
          :d="road.d" :data-direction="opposite ? 'opposite' : 'same'"
          :class="{ opposite, planned }" stroke-width="16" stroke-opacity=".46"
          vector-effect="non-scaling-stroke" />
    <circle v-for="{ node, planned } in sections.nodes" :key="node.id" :data-node="node.id"
            :cx="node.x" :cy="node.y" :r="9 * unit" :class="{ planned }"
            stroke-width="2.5" vector-effect="non-scaling-stroke" />
  </g>
</template>

<style scoped>
.shared-routes { stroke: light-dark(#169cde, #69caff); }
.opposite { stroke: light-dark(#ed9600, #ffbf52); stroke-opacity: .65; }
path.planned { stroke-dasharray: 9 5; }
circle.planned { stroke-dasharray: 5 3; }
</style>
