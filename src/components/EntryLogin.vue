<script setup>
import { ref } from 'vue'
import logo from '../assets/header/logo.svg?raw'

const emit = defineEmits(['signed-in'])
const username = ref('admin')
const password = ref('admin')
const passwordInput = ref(null)
const revealed = ref(false)
const invalid = ref(false)

function signIn() {
  if (username.value.trim() !== 'admin' || password.value !== 'admin') {
    invalid.value = true
    passwordInput.value.focus()
    passwordInput.value.select()
    return
  }
  password.value = ''
  emit('signed-in')
}
</script>

<template>
  <main class="login">
    <div class="layout">
      <div v-once class="identity">
        <svg class="compass" viewBox="-80 -80 160 160" fill="none" aria-hidden="true">
          <g stroke="currentColor">
            <line v-for="tick in 60" :key="tick" :transform="`rotate(${tick * 6})`"
                  y1="-70" :y2="tick % 5 ? -65 : -61" />
            <path d="M0-78V-57M0 57V78M-78 0H-57M57 0H78" stroke-width="1.5" />
          </g>
          <g transform="rotate(45)">
            <path d="M0-76V-63" stroke="var(--color-accent)" stroke-width="2.5" />
            <path d="M0-33 16.5 18 0 4.5-16.5 18Z" fill="currentColor" />
          </g>
        </svg>
        <div class="logo" v-html="logo"></div>
      </div>
      <form aria-labelledby="sign-in" @submit.prevent="signIn" @input="invalid = false">
        <h1 id="sign-in">Sign in</h1>
        <label for="entry-user">Username</label>
        <input id="entry-user" v-model="username" autocomplete="username" autocapitalize="none"
               spellcheck="false" required :aria-invalid="invalid" :aria-describedby="invalid ? 'entry-error' : null" />
        <label for="entry-pass">Password</label>
        <div class="password">
          <input id="entry-pass" ref="passwordInput" v-model="password" :type="revealed ? 'text' : 'password'"
                 autocomplete="current-password" spellcheck="false" autocapitalize="none"
                 required :aria-invalid="invalid" :aria-describedby="invalid ? 'entry-error' : null" />
          <button type="button" class="reveal" :aria-label="revealed ? 'Hide password' : 'Show password'"
                  :title="revealed ? 'Hide password' : 'Show password'" @click="revealed = !revealed">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
                 stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 12Q12 -3 22 12Q12 27 2 12Z" />
              <circle cx="12" cy="12" r="3" />
              <path v-if="revealed" d="M3 3L21 21" />
            </svg>
          </button>
        </div>
        <p v-if="invalid" id="entry-error" role="alert">Incorrect username or password.</p>
        <button type="submit">Sign in</button>
      </form>
    </div>
  </main>
</template>

<style scoped>
.login {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 32px;
  background: url('../assets/entry/routes.svg') center / cover no-repeat, var(--ui-canvas);
  color: var(--ui-text);
  font-size: 13px;
  line-height: 1.5;
}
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
form {
  display: grid;
  padding: 32px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface);
  box-shadow: 0 12px 40px rgb(15 31 52 / 9%);
}
h1 { margin-bottom: 4px; font-size: 18px; font-weight: 400; }
label { margin: 18px 0 6px; }
input, button { height: 40px; border-radius: 4px; }
input {
  width: 100%;
  min-width: 0;
  padding: 0 12px;
  background: var(--ui-canvas);
  border: 1px solid var(--ui-border);
}
input:hover { border-color: var(--ui-muted); }
input:focus { outline: none; border-color: var(--ui-primary); }
.password { position: relative; }
.password input { padding-right: 44px; }
button { cursor: pointer; }
button:focus-visible { outline: 2px solid var(--ui-link); outline-offset: 3px; }
.reveal {
  display: grid;
  place-items: center;
  position: absolute;
  inset: 0 0 0 auto;
  width: 40px;
  color: var(--ui-muted);
}
.reveal:hover { color: var(--ui-link); }
button[type="submit"] {
  margin-top: 26px;
  background: var(--ui-primary);
  color: var(--ui-on-primary);
  font-size: 14px;
}
button[type="submit"]:hover { background: var(--ui-primary-hover); }
button[type="submit"]:active { background: var(--ui-primary-pressed); }
[role="alert"] { margin-top: 10px; color: light-dark(#ae3826, #ffab96); }
input[aria-invalid="true"] { border-color: light-dark(#ae3826, #ffab96); }
@media (max-width: 740px) {
  .login { padding: 24px 16px; }
  .layout { grid-template-columns: minmax(0, 360px); justify-content: center; gap: 32px; }
  .identity { gap: 18px; }
  .compass { width: 88px; }
  .logo { width: min(84%, 272px); }
  form { padding: 24px; }
  input { font-size: 16px; }
}
@media (max-height: 540px) and (max-width: 740px) {
  .compass { display: none; }
  .layout { gap: 20px; }
}
</style>
