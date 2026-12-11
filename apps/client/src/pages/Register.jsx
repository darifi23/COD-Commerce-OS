import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useAuth } from '../contexts/AuthContext'
import { useLanguage } from '../i18n/LanguageContext'
import { AuthLayout } from '../components/layout/AuthLayout'
import { Button, FormField, Input, Select, Spinner } from '../components/ui'
import { apiErrorMessage } from '../lib/utils'

const CURRENCIES = ['MAD', 'EUR', 'USD']
const TIMEZONES = ['Africa/Casablanca', 'Europe/Paris', 'UTC']

export function Register() {
  const { register: registerUser } = useAuth()
  const { t, locale, setLocale } = useLanguage()
  const navigate = useNavigate()
  const [serverError, setServerError] = useState('')

  // API contract (docs/API_DOCUMENTATION.md §2): register creates the user
  // AND the first workspace in a single call, so workspaceName is part of
  // this form. (Not a DB transaction: the server creates them sequentially.)
  const schema = z
    .object({
      name: z.string().min(2, t('validation.nameMin')),
      email: z.string().min(1, t('validation.required')).email(t('validation.emailInvalid')),
      password: z
        .string()
        .min(8, t('validation.passwordMin'))
        .regex(/^(?=.*[A-Za-z])(?=.*\d).+$/, t('validation.passwordStrength')),
      confirmPassword: z.string().min(1, t('validation.required')),
      workspaceName: z.string().min(2, t('validation.workspaceNameMin')),
      currency: z.string().min(1),
      timezone: z.string().min(1),
      language: z.string().min(1),
    })
    .refine((v) => v.password === v.confirmPassword, {
      path: ['confirmPassword'],
      message: t('validation.passwordsMismatch'),
    })

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      email: '',
      password: '',
      confirmPassword: '',
      workspaceName: '',
      currency: 'MAD',
      timezone: 'Africa/Casablanca',
      language: locale,
    },
  })

  // Picking a language switches the whole UI immediately; it is sent as
  // the account/workspace locale on submit.
  const languageField = register('language')
  const handleLanguageChange = (event) => {
    languageField.onChange(event)
    setLocale(event.target.value, { authChoice: true })
  }

  const onSubmit = async (values) => {
    setServerError('')
    try {
      // The API field is `locale`, not `language` (docs/API_DOCUMENTATION.md
      // §2): the backend Zod schema strips unknown keys, so sending
      // `language` would silently fall back to the default locale.
      const { confirmPassword: _confirm, language, ...rest } = values
      await registerUser({ ...rest, locale: language })
      navigate('/', { replace: true })
    } catch (err) {
      setServerError(apiErrorMessage(err, t('auth.registerFailed')))
    }
  }

  return (
    <AuthLayout title={t('auth.registerTitle')} subtitle={t('auth.registerSubtitle')}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {serverError ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {serverError}
          </p>
        ) : null}
        <FormField label={t('auth.name')} htmlFor="name" error={errors.name?.message} required>
          <Input id="name" autoComplete="name" placeholder={t('auth.namePlaceholder')} {...register('name')} aria-invalid={Boolean(errors.name)} />
        </FormField>
        <FormField label={t('auth.email')} htmlFor="email" error={errors.email?.message} required>
          <Input id="email" type="email" autoComplete="email" placeholder={t('auth.emailPlaceholder')} {...register('email')} aria-invalid={Boolean(errors.email)} />
        </FormField>
        <FormField label={t('auth.workspaceName')} htmlFor="workspaceName" error={errors.workspaceName?.message} hint={t('auth.workspaceNameHint')} required>
          <Input id="workspaceName" autoComplete="organization" placeholder={t('auth.workspaceNamePlaceholder')} {...register('workspaceName')} aria-invalid={Boolean(errors.workspaceName)} />
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label={t('auth.password')} htmlFor="password" error={errors.password?.message} required>
            <Input id="password" type="password" autoComplete="new-password" placeholder={t('auth.passwordPlaceholder')} {...register('password')} aria-invalid={Boolean(errors.password)} />
          </FormField>
          <FormField label={t('auth.confirmPassword')} htmlFor="confirmPassword" error={errors.confirmPassword?.message} required>
            <Input id="confirmPassword" type="password" autoComplete="new-password" {...register('confirmPassword')} aria-invalid={Boolean(errors.confirmPassword)} />
          </FormField>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <FormField label={t('auth.currency')} htmlFor="currency">
            <Select id="currency" {...register('currency')}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
          </FormField>
          <FormField label={t('auth.timezone')} htmlFor="timezone">
            <Select id="timezone" {...register('timezone')}>
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>{tz}</option>
              ))}
            </Select>
          </FormField>
          <FormField label={t('auth.language')} htmlFor="language">
            <Select id="language" {...languageField} onChange={handleLanguageChange}>
              <option value="en">English</option>
              <option value="fr">Français</option>
              <option value="ar">العربية</option>
            </Select>
          </FormField>
        </div>
        <Button type="submit" className="w-full" size="lg" disabled={isSubmitting}>
          {isSubmitting ? <Spinner label={t('common.loading')} /> : t('auth.registerButton')}
        </Button>
        <p className="text-center text-sm text-slate-500 dark:text-slate-400">
          {t('auth.haveAccount')}{' '}
          <Link to="/login" className="font-medium text-brand-700 hover:text-brand-800">
            {t('auth.logInHere')}
          </Link>
        </p>
      </form>
    </AuthLayout>
  )
}

export default Register
