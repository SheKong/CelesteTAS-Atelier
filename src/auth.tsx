import { useState, type FormEvent } from 'react'
import { ArrowLeft, KeyRound, LogIn, UserPlus } from 'lucide-react'
import { api, CopyButton, message, path, t, useApp } from './shared.js'

type Mode = 'login' | 'register' | 'recover' | 'link' | 'change'

export function PasswordForm({ initial = 'login' }: { initial?: Mode }) {
  const [mode, setMode] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState('')
  const { meta } = useApp()
  const title = {
    login: t('登录', 'Sign in'),
    register: t('注册', 'Register'),
    recover: t('重设密码', 'Reset password'),
    link: t('添加站内登录', 'Add password sign-in'),
    change: t('修改密码', 'Change password'),
  }
  function switchTo(next: Mode) {
    setMode(next)
    setError('')
  }
  function done() {
    if (path === '/login-error' || mode !== 'login') location.assign('/me')
    else location.reload()
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const fields = new FormData(form)
    if (mode !== 'login' && fields.get('password') !== fields.get('repeat')) {
      setError(t('两次密码不一致', 'Passwords do not match'))
      return
    }
    fields.delete('repeat')
    setBusy(true)
    setError('')
    try {
      const result = await api('/api/auth/password', { mode, ...Object.fromEntries(fields) })
      form.reset()
      if (result.recovery_code) setRecovery(result.recovery_code)
      else done()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  if (recovery)
    return (
      <div className="stack" role="status">
        <h3>{t('一次性恢复码', 'One-time recovery code')}</h3>
        <p>
          {t(
            '请妥善保存。找回密码时需要登录名和恢复码，此码只显示一次。',
            'Store this code safely with your login name. It is shown only once and is required for recovery.',
          )}
        </p>
        <div className="inline">
          <code>{recovery}</code>
          <CopyButton value={recovery} />
        </div>
        <button className="accent" onClick={done}>
          {t('已保存，进入我的协作', 'Saved, continue to my work')}
        </button>
      </div>
    )
  return (
    <form className="auth-form" onSubmit={submit}>
      <fieldset className="stack" disabled={busy}>
        {(mode === 'login' || mode === 'register') && (
          <div className="auth-modes">
            {(['login', 'register'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => switchTo(m)}>
                {title[m]}
              </button>
            ))}
          </div>
        )}
        {mode === 'recover' && (
          <button className="plain" type="button" onClick={() => switchTo('login')}>
            <ArrowLeft />
            {t('返回登录', 'Back to sign in')}
          </button>
        )}
        {mode !== 'change' && (
          <label>
            {t('登录名', 'Login name')}
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="off"
              spellCheck={false}
              minLength={3}
              maxLength={32}
              required
            />
            {(mode === 'register' || mode === 'link') && (
              <small>
                {t(
                  '3–32 个字符，支持中文、字母、数字、下划线和短横线。登录名不公开。',
                  '3–32 letters, numbers, underscores or hyphens. Your login name stays private.',
                )}
              </small>
            )}
          </label>
        )}
        {mode === 'recover' && (
          <label>
            {t('恢复码', 'Recovery code')}
            <input name="recovery_code" autoComplete="off" required />
          </label>
        )}
        {mode === 'change' && (
          <label>
            {t('当前密码', 'Current password')}
            <input type="password" name="current_password" autoComplete="current-password" required />
          </label>
        )}
        <label key={mode}>
          {mode === 'login' ? t('密码', 'Password') : t('新密码', 'New password')}
          <input
            type="password"
            name="password"
            required
            minLength={mode === 'login' ? 1 : 12}
            maxLength={256}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            placeholder={mode === 'login' ? '' : t('至少 12 个字符', 'At least 12 characters')}
          />
        </label>
        {mode !== 'login' && (
          <label>
            {t('确认密码', 'Confirm password')}
            <input type="password" name="repeat" required autoComplete="new-password" maxLength={256} />
          </label>
        )}
        {mode === 'recover' && (
          <small>
            {t(
              '重设将退出其他设备并撤销代理令牌。',
              'Resetting signs out all other sessions and revokes agent tokens.',
            )}
          </small>
        )}
        {error && (
          <div role="alert" className="notice">
            {error}
            {mode === 'link' && <a href="/api/auth/login">{t('重新授权 Discord', 'Reauthorize Discord')}</a>}
          </div>
        )}
        <button className="accent" type="submit">
          {mode === 'login' ? <LogIn /> : mode === 'register' ? <UserPlus /> : <KeyRound />}
          {mode === 'login'
            ? t('使用密码登录', 'Sign in with password')
            : mode === 'register'
              ? t('创建账户', 'Create account')
              : title[mode]}
        </button>
        {mode === 'login' && (
          <button className="plain" type="button" onClick={() => switchTo('recover')}>
            {t('忘记密码？', 'Forgot password?')}
          </button>
        )}
        {initial === 'login' && !meta?.demo && mode !== 'recover' && (
          <a className="btn" href="/api/auth/login">
            {t('使用 Discord 继续', 'Continue with Discord')}
          </a>
        )}
      </fieldset>
    </form>
  )
}
