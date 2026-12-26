<script setup>
import { NButton, NRadioButton, NRadioGroup, NSwitch } from 'naive-ui'
import { notifications, notificationDefaults } from '../../composables/useAlarmNotifications'
import { SEVERITY } from '../../lib/alarms'
</script>

<template>
  <section class="setting-block">
    <h3 id="minimum-level">Minimum severity</h3>
    <p>Notify for new active alarms at this level or higher. All alarms remain visible in Events.</p>
    <NRadioGroup aria-labelledby="minimum-level" size="small" v-model:value="notifications.minimum">
      <NRadioButton v-for="(level, key) in SEVERITY" :key="key" :value="key">{{ level.label }}</NRadioButton>
    </NRadioGroup>
  </section>
  <section class="setting-block setting-line">
    <div><h3>Pop-up notifications</h3><p>Show a message in COMPASS when a new alarm arrives.</p></div>
    <NSwitch size="small" v-model:value="notifications.popup" aria-label="Pop-up notifications" />
  </section>
  <section class="setting-block setting-line">
    <div><h3>Alarm sound</h3><p>Play one short tone per update. After opening the page, click once to allow audio.</p></div>
    <NSwitch size="small" v-model:value="notifications.sound" aria-label="Alarm sound" />
  </section>
  <div class="setting-line">
    <p>Notifications follow the Events polling interval while this tab is visible.</p>
    <NButton size="small" @click="notifications = { ...notificationDefaults }">Restore defaults</NButton>
  </div>
</template>

<style scoped>
.n-radio-group { margin-top: 14px; }
@media (max-width: 430px) { .n-radio-group :deep(.n-radio-button) { padding-inline: 8px; } }
</style>
