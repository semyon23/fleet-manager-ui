<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import GeneralSettings from '../components/settings/GeneralSettings.vue'
import MissionSettings from '../components/settings/MissionSettings.vue'
import ConnectionSettings from '../components/settings/ConnectionSettings.vue'
import ShiftSettings from '../components/statistics/ShiftSettings.vue'
import MapSettings from '../components/settings/MapSettings.vue'
import NotificationSettings from '../components/settings/NotificationSettings.vue'

const route = useRoute()
const router = useRouter()
const pages = [
  { id: 'general', heading: 'General settings', title: 'General', view: GeneralSettings, icon: 'M3 5h4m4 0h10M3 12h10m4 0h4M3 19h4m4 0h10M7 3h4v4H7zM13 10h4v4h-4zM7 17h4v4H7z' },
  { id: 'connection', heading: 'Server connections', title: 'Connection', view: ConnectionSettings, icon: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4' },
  { id: 'shifts', heading: 'Shift schedule', title: 'Work Shifts', view: ShiftSettings, icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2' },
  { id: 'map', heading: 'Live Map layers', title: 'Map Display', view: MapSettings, icon: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5' },
  { id: 'missions', heading: 'Mission monitoring', title: 'Missions', view: MissionSettings, icon: 'M4 5h16v14H4zM8 10h8M8 14h5' },
  { id: 'notifications', heading: 'Alarm notifications', title: 'Notifications', view: NotificationSettings, icon: 'M5 10a7 7 0 1 1 14 0v4l2 3H3l2-3zM10 20q2 3 4 0' },
]
const current = computed(() => pages.find(p => p.id === route.query.tab) || pages[0])
</script>

<template>
  <div class="preferences">
    <aside aria-label="Settings">
      <h2>Settings</h2>
      <button v-for="page in pages" :key="page.id" @click="router.replace({ query: { tab: page.id } })"
                  :class="{ selected: current === page }" :aria-current="current === page ? 'page' : 'false'">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
          <path :d="page.icon" />
        </svg>{{ page.title }}
      </button>
    </aside>
    <div class="preference-body">
      <h2>{{ current.heading }}</h2>
      <component :is="current.view" />
    </div>
  </div>
</template>

<style>
.preferences { display: grid; grid-template-columns: 215px minmax(0, 1fr); min-height: 100%; font-size: 13px; }
.preferences aside { border-right: 1px solid var(--ui-border); background: var(--ui-surface); }
.preferences h2 { font-size: 15px; font-weight: 500; }
.preferences aside h2 { padding: 18px 22px; border-bottom: 1px solid var(--ui-border); margin-bottom: 8px; }
.preferences aside button { cursor: pointer; width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 19px; border-left: 3px solid transparent; }
.preferences aside svg { width: 17px; height: 17px; color: var(--ui-muted); }
.preferences aside button:hover, .preferences aside button.selected { background: var(--ui-hover); }
.preferences aside button.selected { border-color: var(--color-accent); }
.preferences aside button.selected svg { color: var(--ui-link); }
.preference-body { width: 100%; max-width: 820px; padding: 19px 28px; min-width: 0; }
.preference-body > h2 { margin-bottom: 16px; }
.preferences .setting-block { padding: 18px 20px; border: 1px solid var(--ui-border); border-radius: 5px; background: var(--ui-surface); margin-bottom: 14px; }
.preferences h3 { font-weight: 500; font-size: 13px; }
.preferences p { color: var(--ui-muted); font-size: 12px; line-height: 1.55; }
.preferences h3 + p, .preferences .check + p { margin-top: 6px; }
.preferences .setting-line, .preferences .settings-actions { display: flex; gap: 10px 16px; justify-content: space-between; align-items: center; flex-wrap: wrap; }
.preferences .setting-line > div:first-child:not(.n-radio-group) { flex: 1; }
.preferences .settings-actions { gap: 8px; margin-top: 14px; }
.preferences .settings-actions > :first-child { margin-right: auto; }
@media (max-width: 700px) {
  .preferences { grid-template-columns: minmax(0, 1fr); align-content: start; }
  .preferences aside { display: flex; flex-wrap: wrap; padding: 5px; border-right: none; border-bottom: 1px solid var(--ui-border); }
  .preferences aside h2, .preferences aside svg { display: none; }
  .preferences aside button { width: auto; padding: 7px 9px; border-left: 0; border-bottom: 2px solid transparent; }
  .preference-body { padding: 14px 12px; }
  .preferences .setting-block { padding: 13px; }
}
</style>
