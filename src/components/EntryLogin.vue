<script setup>
import { ref } from 'vue'
import { login } from '../api/auth'

const props = defineProps({ demo: Boolean })
const emit = defineEmits(['signed-in'])
const username = ref(props.demo ? 'admin' : '')
const password = ref(props.demo ? 'admin' : '')
const passwordInput = ref(null)
const revealed = ref(false)
const invalid = ref('')
const pending = ref(false)

async function signIn() {
  if (pending.value) return
  pending.value = true
  invalid.value = ''
  try {
    if (!props.demo) await login(username.value.trim(), password.value)
    else if (username.value.trim() !== 'admin' || password.value !== 'admin') {
      invalid.value = 'Incorrect username or password.'
      return
    }
    password.value = ''
    emit('signed-in')
  } catch (error) {
    if (error.code === 'SECURE_LOGIN_REQUIRED') invalid.value = error.message
    else if (error.status === 401) invalid.value = 'Incorrect email or password.'
    else invalid.value = 'Cannot sign in to FMS Control. Check the server connection.'
  } finally {
    pending.value = false
    if (invalid.value) {
      passwordInput.value.focus()
      passwordInput.value.select()
    }
  }
}
</script>

<template>
  <form aria-labelledby="sign-in" @submit.prevent="signIn" @input="invalid = ''">
    <h1 id="sign-in">Sign in</h1>
    <label for="entry-user">{{ demo ? 'Username' : 'Email' }}</label>
    <input id="entry-user" v-model="username" :type="demo ? 'text' : 'email'" autocomplete="username" autocapitalize="none"
           spellcheck="false" required :aria-invalid="!!invalid" :aria-describedby="invalid ? 'entry-error' : null" />
    <label for="entry-pass">Password</label>
    <div class="password">
      <input id="entry-pass" ref="passwordInput" v-model="password" :type="revealed ? 'text' : 'password'"
             autocomplete="current-password" spellcheck="false" autocapitalize="none"
             required :aria-invalid="!!invalid" :aria-describedby="invalid ? 'entry-error' : null" />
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
    <p v-if="invalid" id="entry-error" role="alert">{{ invalid }}</p>
    <button type="submit" :disabled="pending">{{ pending ? 'Signing in…' : 'Sign in' }}</button>
  </form>
</template>

<style scoped>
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
  form { padding: 24px; }
  input { font-size: 16px; }
}
</style>
