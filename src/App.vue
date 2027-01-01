<script setup>
import { NConfigProvider, NMessageProvider, NDialogProvider, darkTheme } from 'naive-ui'
import { onMounted, onBeforeUnmount, computed, provide, ref, watch } from 'vue'
import AppStatusbar from './components/AppStatusbar.vue'
import AppTopbar from './components/AppTopbar.vue'
import { useRobotsStore } from './stores/robots'
import { useRobotCommands } from './stores/robotCommands'
import { useMapsStore } from './stores/maps'
import { useAlarmsStore } from './stores/alarms'
import { useTheme } from './composables/useTheme'
import { useBackendHealth } from './composables/useBackendHealth'
import { useRobotMqtt } from './composables/useRobotMqtt'

const robots = useRobotsStore()
useRobotCommands()
const mapFullscreen = ref(false)
provide('mapFullscreen', mapFullscreen)
const { palette } = useTheme()
const naiveTheme = computed(() => {
  const { dark, canvas, surface, raised, hover, text, muted, border, primary,
    primaryHover, primaryPressed, onPrimary, link } = palette.value

  return {
    base: dark ? darkTheme : null,
    overrides: {
      common: {
        baseColor: onPrimary,
        primaryColor: primary,
        primaryColorHover: primaryHover,
        primaryColorPressed: primaryPressed,
        primaryColorSuppl: primary,
        infoColor: link,
        bodyColor: canvas,
        cardColor: surface,
        tableColor: surface,
        modalColor: surface,
        popoverColor: raised,
        inputColor: dark ? canvas : surface,
        actionColor: raised,
        tableHeaderColor: raised,
        tableColorHover: hover,
        tableColorStriped: canvas,
        tabColor: raised,
        tagColor: raised,
        hoverColor: hover,
        borderColor: border,
        dividerColor: border,
        textColorBase: text,
        textColor1: text,
        textColor2: text,
        textColor3: muted,
        placeholderColor: muted,
        borderRadius: '4px',
        fontSize: '13px',
        fontSizeMedium: '13px',
        fontWeightStrong: '500',
        fontFamily: 'var(--font-sans)',
        fontFamilyMono: 'var(--font-mono)',
      },
      Input: { border: `1px solid ${border}` },
      InternalSelection: { border: `1px solid ${border}` },
      Switch: { railColor: muted, buttonColor: onPrimary },
    },
  }
})
const health = useBackendHealth()
const robotMqtt = useRobotMqtt()

// Track roster changes, never high-frequency pose updates.
watch(() => robots.byId, roster => robotMqtt.syncRobots([...roster.values()]), { immediate: true })

onMounted(() => {
  // Глобальный опрос GET /fms/robots: всё, что считает fms (статус, готовность, миссия).
  robots.startPolling()
  // Открытые тревоги: значок в шапке виден на любой странице (контракт 8.3)
  useAlarmsStore().startPolling()
  // Список карт — один раз: меняются редко, экран Maps перечитывает его сам
  useMapsStore().load().catch((e) => console.warn('[maps] list not loaded:', e.message))
  // Состояние FMS Server в строке состояния.
  health.startPing()
  // MQTT over WS: живая поза и связь роботов напрямую от брокера. Подписки следуют за списком
  // роботов из опроса. Пустой mqttUrl в config.js или mock-режим → выключено.
  // WebSocket fms убран (контракт v2): всё остальное — опросом REST.
  robotMqtt.connect()
})
onBeforeUnmount(() => {
  robots.stopPolling()
  useAlarmsStore().stopPolling()
  health.stopPing()
  robotMqtt.disconnect()
})
</script>

<template>
  <NConfigProvider :theme="naiveTheme.base" :theme-overrides="naiveTheme.overrides">
    <NMessageProvider>
      <NDialogProvider>
        <div class="flex h-dvh flex-col overflow-hidden bg-(--ui-canvas) text-(color:--ui-text)">
          <AppTopbar v-if="!mapFullscreen" />
          <main class="min-h-0 flex-1" :class="{
            'editor-area': $route.name === 'map-editor',
            'overflow-hidden': ['live', 'robots', 'missions', 'events'].includes($route.name),
            'overflow-auto': !['live', 'robots', 'missions', 'events'].includes($route.name),
            'p-3': !['live', 'robots', 'missions', 'events', 'dashboard', 'settings', 'map-editor'].includes($route.name),
          }">
            <h1 class="sr-only">{{ $route.meta.title }}</h1>
            <RouterView />
          </main>
          <AppStatusbar />
        </div>
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>

<style scoped>
/* Редактор занимает пространство между панелями при любой высоте меню. */
.editor-area :deep(.editor-root) { height: 100%; }
</style>
