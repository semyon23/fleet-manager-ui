import { h, onScopeDispose } from 'vue'
import { useDialog } from 'naive-ui'

// Последствия — details.warnings (CONFIRMATION_REQUIRED), иначе текст ошибки (ROBOT_BUSY)
export function consequencesOf(error) {
  const warnings = error?.details?.warnings
  return Array.isArray(warnings) && warnings.length ? warnings : [error?.message].filter(Boolean)
}

export async function runRisky(run, confirm) {
  try {
    return await run(false)
  } catch (e) {
    if (e?.status !== 409 || e?.code !== 'CONFIRMATION_REQUIRED') throw e
    if (!await confirm(consequencesOf(e))) return null
    return run(true)
  }
}

// В компоненте: const risky = useRiskyAction(); await risky((force) => ..., { title, positiveText, note })
export function useRiskyAction() {
  const dialog = useDialog()
  // The dialog provider outlives the form that initiated the operation.
  const prompts = new Set()
  let disposed = false
  onScopeDispose(() => {
    disposed = true
    for (const dismiss of prompts) dismiss()
    prompts.clear()
  })

  return (run, { title, positiveText }) => runRisky(force => disposed ? null : run(force),
    (consequences) => new Promise((resolve) => {
      if (disposed) return resolve(false)
      const prompt = dialog.warning({
        title,
        content: () => h('ul', { class: 'list-disc pl-5' }, consequences.map(text => h('li', text))),
        positiveText,
        negativeText: 'Cancel',
        onPositiveClick: () => resolve(true),
        onNegativeClick: () => resolve(false),
        onClose: () => resolve(false),
        onMaskClick: () => resolve(false),
        onAfterLeave: () => {
          prompts.delete(dismiss)
          resolve(false)
        },
      })
      function dismiss() {
        resolve(false)
        prompt.destroy()
      }
      prompts.add(dismiss)
    }))
}
