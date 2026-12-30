<script setup>
import { onBeforeUnmount, ref } from 'vue'
import App from './App.vue'
import EntryLogin from './components/EntryLogin.vue'
import EntrySplash from './components/EntrySplash.vue'
import logo from './assets/header/logo.svg?raw'
import { getMockMode } from './api/client'
import { requiresLogin } from './lib/connections'

const splashDurationMs = 3500
const demo = getMockMode()
const sessionKey = demo ? 'fm.demo.signedIn' : 'fm.gateway.intro'

function initialPhase() {
  if (requiresLogin()) return 'login'
  try {
    if (sessionStorage.getItem(sessionKey) === '1') return 'workspace'
  } catch { /* The intro is optional. */ }
  return demo ? 'login' : 'splash'
}

const phase = ref(initialPhase())
let splashTimer

function signIn() {
  phase.value = 'splash'
  splashTimer = window.setTimeout(() => {
    if (!requiresLogin()) {
      try { sessionStorage.setItem(sessionKey, '1') } catch { /* This page only. */ }
    }
    phase.value = 'workspace'
  }, splashDurationMs)
}

function restart() {
  window.location.reload()
}

function sessionEnded() {
  window.clearTimeout(splashTimer)
  // Start with empty stores. If an unsaved draft blocks reload, keep the old workspace closed.
  phase.value = 'ended'
  restart()
}

if (phase.value === 'splash') signIn()
window.addEventListener('fm-session-ended', sessionEnded)
onBeforeUnmount(() => {
  window.clearTimeout(splashTimer)
  window.removeEventListener('fm-session-ended', sessionEnded)
})
</script>

<template>
  <App v-if="phase === 'workspace'" />
  <main v-else :class="phase">
    <div class="layout">
      <EntrySplash v-if="phase === 'splash'" />
      <div v-once class="identity">
        <svg class="compass" viewBox="-80 -80 160 160" fill="none" aria-hidden="true">
          <g stroke="currentColor">
            <line v-for="tick in 60" :key="tick" :transform="`rotate(${tick * 6})`"
                  y1="-70" :y2="tick % 5 ? -65 : -61" />
            <path d="M0-78V-57M0 57V78M-78 0H-57M57 0H78" stroke-width="1.5" />
          </g>
          <path transform="rotate(45)" d="M0-76V-63" stroke="var(--color-accent)" stroke-width="2.5" />
          <path class="needle" transform="rotate(45)" d="M0-33 16.5 18 0 4.5-16.5 18Z" fill="currentColor" />
        </svg>
        <div class="logo" v-html="logo"></div>
      </div>
      <Transition name="form">
        <EntryLogin v-if="phase === 'login'" :demo="demo" @signed-in="signIn" />
        <button v-else-if="phase === 'ended'" type="button" @click="restart">Sign in again</button>
      </Transition>
    </div>
  </main>
</template>

<style scoped>
main {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 32px;
  background: var(--ui-canvas);
  color: var(--ui-text);
  font-size: 13px;
  line-height: 1.5;
}
.login { background-image: url('./assets/entry/routes.svg'); background-size: cover; background-position: center; }
.layout {
  display: grid;
  width: min(100%, 924px);
  grid-template-columns: minmax(0, 1fr) 360px;
  align-items: center;
  gap: clamp(64px, 11vw, 164px);
}
.identity {
  display: grid;
  justify-items: center;
  gap: 34px;
  background: var(--ui-canvas);
  box-shadow: 0 0 28px 18px var(--ui-canvas);
}
.compass { width: 150px; color: var(--ui-link); }
.logo { width: min(100%, 368px); }
.logo :deep(svg) { width: 100%; height: auto; }
/* Обводка цветом фона утончает только буквы увеличенного логотипа. */
.logo :deep(path) {
  stroke: var(--ui-canvas);
  stroke-width: .42px;
  stroke-linejoin: round;
}
@media (max-width: 740px) {
  .login { padding: 24px 16px; }
  .layout { grid-template-columns: minmax(0, 360px); justify-content: center; gap: 32px; }
  .identity { gap: 18px; }
  .compass { width: 88px; }
  .logo { width: min(84%, 272px); }
}
@media (max-height: 540px) and (max-width: 740px) {
  .login .compass { display: none; }
  .layout { gap: 20px; }
}

.splash {
  --scene-width: min(100vw, 177.778dvh);
  position: fixed;
  inset: 0;
  overflow: hidden;
}
.splash .identity {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: var(--scene-width);
  aspect-ratio: 16 / 9;
  display: block;
  background: none;
  box-shadow: none;
  pointer-events: none;
}
.splash .logo, .splash .compass {
  position: absolute;
  transform: translate(-50%, -50%);
}
.splash .logo { left: 29%; top: 42%; width: 40%; }
.splash .compass { left: 71.5%; top: 43%; width: 16%; }
@media (max-aspect-ratio: 1/1) {
  .splash .identity { width: 100%; height: 100%; }
  .splash .logo { left: 50%; top: 50%; width: min(76vw, 400px); }
  .splash .compass { left: 50%; top: 32%; width: min(32vw, 18dvh); }
}
@media (prefers-reduced-motion: no-preference) {
  .form-leave-active { grid-column: -2; animation: disappear .2s ease-out forwards; pointer-events: none; }
  .splash .identity { animation: appear .28s ease-out .12s backwards; }
  .splash { animation: disappear .5s ease-in 3s forwards; }
  .splash .needle {
    animation: align 2.6s cubic-bezier(.36, 0, .18, 1) .4s both;
  }
}
@media (max-width: 740px) {
  .form-leave-active { display: none; }
}
@keyframes appear { from { opacity: 0; } }
@keyframes disappear { to { opacity: 0; } }
@keyframes align {
  from { transform: rotate(45deg); }
  to { transform: rotate(405deg); }
}
</style>
