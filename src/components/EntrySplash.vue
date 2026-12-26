<script setup>
import { version } from '../../package.json'
</script>

<template>
  <div class="startup" role="status">
    <svg class="network" viewBox="0 0 800 450" fill="none" aria-hidden="true">
      <g stroke="currentColor" stroke-width=".7" opacity=".34">
        <path d="M52-300V31a12 12 0 0 0 12 12H378a12 12 0 0 1 12 12V112
                 M-600 67H129a12 12 0 0 0 12-12V43M390 79H641a12 12 0 0 0 12-12V-300
                 M390 101H315M653 50H698a8 8 0 0 0 8-8V39
                 M469 166H445a12 12 0 0 1-12-12V112a12 12 0 0 1 12-12H685a12 12 0 0 1 12 12V225a12 12 0 0 0 12 12H754
                 M697 163H720M1400 96H766a12 12 0 0 0-12 12V293a12 12 0 0 1-12 12H504
                 M504 305H496a12 12 0 0 0-12 12V381a12 12 0 0 0 12 12H1400
                 M507 275H631a12 12 0 0 1 12 12V305M622 305V347a8 8 0 0 0 8 8H673
                 M-600 280H70a12 12 0 0 1 12 12V327a12 12 0 0 0 12 12H484
                 M82 302H155a8 8 0 0 0 8-8V284M400 271V407
                 M400 290H320a8 8 0 0 1-8-8V275M400 388H361
                 M-600 189H33a12 12 0 0 0 12-12V115a12 12 0 0 1 12-12H213a12 12 0 0 0 12-12V43
                 M45 141H80M225 83H267
                 M478-300V29a12 12 0 0 0 12 12H577a12 12 0 0 1 12 12V79
                 M754 158H1400M697 202H754
                 M-600 247H206a12 12 0 0 1 12 12V339M218 287H259
                 M102 339V361a12 12 0 0 0 12 12H268a12 12 0 0 0 12-12V339
                 M484 365H549a12 12 0 0 0 12-12V305
                 M1400 336H732a12 12 0 0 0-12 12V393" />
        <circle v-for="[x,y] in [[390,115],[312,101],[706,36],[472,166],[723,163],[504,275],
                                  [676,355],[163,281],[400,268],[400,410],[312,272],[358,388],
                                  [83,141],[270,83],[262,287]]"
                :key="x + '-' + y" :cx="x" :cy="y" r="3" />
        <circle cx="400" cy="339" r="3" fill="currentColor" />
      </g>
      <g class="traffic" fill="currentColor">
        <g v-for="route in ['east', 'south', 'northwest', 'northeast', 'southwest', 'southeast']"
           :key="route" :class="route">
          <circle r="7" opacity=".14" />
          <circle r="3" />
        </g>
      </g>
    </svg>
    <footer>
      <div class="progress">Starting COMPASS...</div>
      <span>v{{ version }}</span>
    </footer>
  </div>
</template>

<style scoped>
.startup { position: absolute; inset: 0; color: var(--ui-muted); }
.network {
  position: absolute;
  width: var(--scene-width);
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  overflow: visible;
  color: #7997bd;
}
.traffic { color: light-dark(#487cb8, #91bdeb); }
.east { offset-path: path('M287 339H484'); }
.south { offset-path: path('M400 271V407'); }
.northwest { offset-path: path('M150 43H378a12 12 0 0 1 12 12V101'); }
.northeast { offset-path: path('M589 79V53a12 12 0 0 0-12-12H490a12 12 0 0 1-12-12V0'); }
.southwest { offset-path: path('M218 339V259a12 12 0 0 0-12-12H42'); }
.southeast { offset-path: path('M754 186V293a12 12 0 0 1-12 12H620'); }
footer {
  position: absolute;
  inset: auto 5.5% 5%;
  display: flex;
  justify-content: space-between;
  align-items: end;
}
.progress { width: min(30vw, 360px); min-width: 154px; border-bottom: 2px solid var(--ui-border); }
.progress::after {
  content: '';
  display: block;
  height: 2px;
  margin: 8px 0 -2px;
  background: var(--color-accent);
  transform-origin: left;
}
@media (max-aspect-ratio: 1/1) {
  .network {
    width: 177.778dvh;
    mask-image: linear-gradient(black 16%, transparent 26% 55%, black 65%);
  }
}
@media (prefers-reduced-motion: no-preference) {
  footer { animation: appear .28s ease-out .12s backwards; }
  .network { animation: appear .8s ease-out .4s backwards; }
  .progress::after { animation: advance 3s linear; }
  .traffic { animation: travel 2.3s linear .65s both; }
  .traffic g { animation: move 2.3s linear .65s both; }
  .traffic .east { animation-name: yield; }
}
@keyframes appear { from { opacity: 0; } }
@keyframes advance { from { transform: scaleX(0); } }
@keyframes travel {
  0%, 100% { opacity: 0; }
  14%, 85% { opacity: 1; }
}
@keyframes move { to { offset-distance: 100%; } }
/* На 50% вертикальная точка проходит перекрёсток. Горизонтальная ждёт в 16 единицах от него. */
@keyframes yield {
  0% { animation-timing-function: ease-out; }
  38%, 62% { offset-distance: 97px; animation-timing-function: ease-in; }
  100% { offset-distance: 100%; }
}
</style>
