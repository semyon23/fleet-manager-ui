<script setup>
import { useRoute } from 'vue-router'
import { useAlarmsStore } from '../stores/alarms'
import AppClock from './AppClock.vue'
import FleetStatusTag from './FleetStatusTag.vue'
import { requiresLogin } from '../lib/connections'
import { logout } from '../api/auth'

async function signOut() {
  try { await logout() }
  catch { /* The local session has still ended. */ }
}

const route = useRoute()
const alarms = useAlarmsStore()
const sections = [
  { to: '/live', label: 'Live Map' },
  { to: '/robots', label: 'Robots' },
  { to: '/missions', label: 'Missions' },
  { to: '/events', label: 'Events' },
  { to: '/maps', label: 'Maps' },
  { to: '/dashboard', label: 'Statistics' },
]
</script>

<template>
  <header class="topbar">
    <img class="logo" src="../assets/header/logo.svg" width="150" height="28" alt="COMPASS Fleet Manager System" />
    <nav aria-label="Main">
      <RouterLink v-for="section in sections" :key="section.to" :to="section.to"
                  :class="{ 'router-link-active': section.to === '/maps' && route.name === 'map-editor' }">
        {{ section.label }}
        <FleetStatusTag v-if="section.to === '/events' && alarms.badge"
                        :color="alarms.badge.color" size="tiny" title="Unacknowledged alarms">
          {{ alarms.badge.count }}<span class="sr-only">unacknowledged alarms</span>
        </FleetStatusTag>
      </RouterLink>
    </nav>
    <AppClock />
    <button v-if="requiresLogin()" class="sign-out" @click="signOut">Sign out</button>
    <RouterLink class="settings" to="/settings" title="Settings" aria-label="Settings">
      <img src="../assets/header/settings.svg" width="18" height="18" alt="" />
    </RouterLink>
  </header>
</template>

<style scoped>
.topbar {
  display: flex;
  align-items: center;
  flex: none;
  background: #27313e;
  color: #eff4fa;
  border-bottom: 1px solid #414f60;
}
.logo { margin: 0 16px 0 12px; }
nav { display: flex; margin-right: auto; }
a {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  height: 42px;
  padding: 0 14px;
  gap: 6px;
  font-size: 14px;
  white-space: nowrap;
}
nav a + a::before {
  content: '';
  position: absolute;
  left: 0;
  height: 18px;
  border-left: 1px solid #465361;
}
a:hover, a:focus-visible, .router-link-active { background: #354253; }
a:focus-visible { outline: 1px solid #afd1fb; outline-offset: -2px; }
.router-link-active { box-shadow: inset 0 -2px #f3a043; }
.settings { width: 44px; padding: 0; }
.sign-out { padding: 0 8px; cursor: pointer; font-size: 13px; white-space: nowrap; }

@media (max-width: 899px) {
  .topbar { flex-wrap: wrap; }
  .logo { margin-right: auto; }
  nav {
    order: 1;
    width: 100%;
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    border-top: 1px solid #414f60;
  }
  nav a { height: 36px; padding: 0 4px; }
}
@media (max-width: 579px) {
  nav { grid-template-columns: repeat(3, 1fr); }
  nav a:nth-child(4)::before { display: none; }
}
</style>
