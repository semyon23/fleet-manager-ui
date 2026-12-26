<script setup>
defineProps({ preview:Object, zoom:Number })
const lines = pairs => pairs.map(([a,b])=>'M'+a.u+' '+a.v+'L'+b.u+' '+b.v).join('')
</script>
<template>
  <g v-if="preview?.patch" class="edit-preview" pointer-events="none" fill="none" stroke="#3490e7" :stroke-width="2/zoom">
    <path :d="lines(preview.oldLines)" stroke="#d97d48" :stroke-dasharray="5/zoom" :stroke-width="4/zoom"/>
    <circle v-for="p in preview.removed" :key="p.id" :cx="p.u" :cy="p.v" :r="6/zoom" stroke="#d97d48"/>
    <path :d="lines(preview.lines)" :stroke-width="3/zoom"/>
    <template v-for="([a,b],i) of preview.lines" :key="i">
      <path v-if="Math.hypot(b.v-a.v,b.u-a.u)*zoom>18" d="M-5 -4L0 0L-5 4"
        :transform="'translate('+(a.u*.35+b.u*.65)+' '+(a.v*.35+b.v*.65)+') rotate('+Math.atan2(b.v-a.v,b.u-a.u)*180/Math.PI+') scale('+1/zoom+')'"
        stroke-width="2" stroke="var(--ui-text)"/>
    </template>
    <circle v-for="p in preview.points" :key="p.id" :cx="p.u" :cy="p.v" :r="4.5/zoom" fill="var(--ui-surface)"/>
  </g>
</template>
