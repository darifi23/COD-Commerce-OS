import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useAuth } from '../contexts/AuthContext'
import { useLanguage } from '../i18n/LanguageContext'
import { AuthLayout } from '../components/layout/AuthLayout'
import { Button, FormField, Input, Spinner } from '../components/ui'
import { apiErrorMessage } from '../lib/utils'

export function Login() {
  const { login } = useAuth()
  const { t } = useLanguage()
  const navigate = useNavigate()
  const location = useLocation()
  const [serverError, setServerError] = useState('')

  const schema = z.object({
    email: z.string().min(1, t('validation.required')).email(t('validation.emailInvalid')),
    password: z.string().min(1, t('validation.required')),
  })

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } })

  const onSubmit = async (values) => {
    setServerError('')
    try {
      await login(values)
      const from = location.state?.from?.pathname
      navigate(from && from !== '/login' ? from : '/', { replace: true })
    } catch (err) {
      // A rejected login is UNAUTHENTICATED, whose generic mapping is the
      // session-expired copy — wrong here: the user mistyped credentials.
      setServerError(
        err?.code === 'UNAUTHENTICATED' ? t('auth.loginFailed') : apiErrorMessage(err, t('auth.loginFailed')),
      )
    }
  }

  return (
    <AuthLayout title={t('auth.loginTitle')} subtitle={t('auth.loginSubtitle')}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {serverError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {serverError}
          </p>
        ) : null}
        <FormField label={t('auth.email')} htmlFor="email" error={errors.email?.message} required>
          <Input id="email" type="email" autoComplete="email" placeholder={t('auth.emailPlaceholder')} {...register('email')} aria-invalid={Boolean(errors.email)} />
        </FormField>
        <FormField label={t('auth.password')} htmlFor="password" error={errors.password?.message} required>
          <Input id="password" type="password" autoComplete="current-password" placeholder={t('auth.passwordPlaceholder')} {...register('password')} aria-invalid={Boolean(errors.password)} />
        </FormField>
        <div className="flex justify-end">
          <Link to="/forgot-password" className="text-sm font-medium text-brand-700 hover:text-brand-800">
            {t('auth.forgotPassword')}
          </Link>
        </div>
        <Button type="submit" className="w-full" size="lg" disabled={isSubmitting}>
          {isSubmitting ? <Spinner label={t('common.loading')} /> : t('auth.loginButton')}
        </Button>
        <p className="text-center text-sm text-slate-500 dark:text-slate-400">
          {t('auth.noAccount')}{' '}
          <Link to="/register" className="font-medium text-brand-700 hover:text-brand-800">
            {t('auth.createAccount')}
          </Link>
        </p>
      </form>
    </AuthLayout>
  )
}

export default Login
