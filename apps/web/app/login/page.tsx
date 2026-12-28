'use client';

import { Suspense, useEffect, useReducer, useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, ChoiceGroup, IconButton, Input } from '@fateclaw/chat-ui/ui';
import { LanguageSwitcher } from '@/components/language-switcher';
import { authApi, CaptchaChallenge } from '@/features/auth/api';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { guestPreviewExpiresAt } from '@/features/chat/login-handoff';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { readLoginRedirect } from '@/lib/auth-redirect';
import { isValidMainlandChinaPhone, normalizePhoneNumber } from '@/lib/phone';
import { ArrowLeft, Loader2, RefreshCw, Eye, EyeOff } from 'lucide-react';

type AuthMode = 'login' | 'register';

const AUTH_MODES: ReadonlyArray<readonly [AuthMode, string]> = [
  ['login', 'login.authModes.login'],
  ['register', 'login.authModes.register'],
];

interface LoginFormState {
  mode: AuthMode;
  phone: string;
  password: string;
  showPassword: boolean;
  phoneError: string;
  error: string;
  smsCaptchaCode: string;
  captchaInput: string;
}

const initialLoginForm: LoginFormState = {
  mode: 'login',
  phone: '',
  password: '',
  showPassword: false,
  phoneError: '',
  error: '',
  smsCaptchaCode: '',
  captchaInput: '',
};

type LoginFormAction =
  | {
      type: 'setText';
      field:
        | 'phone'
        | 'password'
        | 'phoneError'
        | 'error'
        | 'smsCaptchaCode'
        | 'captchaInput';
      value: string;
    }
  | { type: 'setShowPassword'; value: boolean }
  | { type: 'switchMode'; mode: AuthMode }
  | { type: 'clearErrors' };

function loginFormReducer(
  state: LoginFormState,
  action: LoginFormAction,
): LoginFormState {
  switch (action.type) {
    case 'setText':
      return { ...state, [action.field]: action.value };
    case 'setShowPassword':
      return { ...state, showPassword: action.value };
    case 'switchMode':
      return {
        ...state,
        mode: action.mode,
        error: '',
        phoneError: '',
        smsCaptchaCode: '',
        captchaInput: '',
      };
    case 'clearErrors':
      return { ...state, error: '', phoneError: '' };
  }
}

interface LoginStatusState {
  submitting: boolean;
  smsSending: boolean;
  smsCooldown: number;
  captcha: CaptchaChallenge | null;
  captchaLoading: boolean;
}

const initialLoginStatus: LoginStatusState = {
  submitting: false,
  smsSending: false,
  smsCooldown: 0,
  captcha: null,
  captchaLoading: false,
};

type LoginStatusAction =
  | {
      type: 'setFlag';
      field: 'submitting' | 'smsSending' | 'captchaLoading';
      value: boolean;
    }
  | { type: 'setCaptcha'; value: CaptchaChallenge | null }
  | { type: 'setCooldown'; value: number }
  | { type: 'tickCooldown' };

function loginStatusReducer(
  state: LoginStatusState,
  action: LoginStatusAction,
): LoginStatusState {
  switch (action.type) {
    case 'setFlag':
      return { ...state, [action.field]: action.value };
    case 'setCaptcha':
      return { ...state, captcha: action.value };
    case 'setCooldown':
      return { ...state, smsCooldown: action.value };
    case 'tickCooldown':
      return {
        ...state,
        smsCooldown: state.smsCooldown <= 1 ? 0 : state.smsCooldown - 1,
      };
  }
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh flex items-center justify-center p-4 bg-canvas">
          <Loader2 size={24} className="animate-spin text-muted" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}

function LoginContent() {
  const { t } = useI18n();
  const router = useRouter();
  const { user, loading, login, register } = useAuth();
  const [form, formDispatch] = useReducer(loginFormReducer, initialLoginForm);
  const [status, statusDispatch] = useReducer(
    loginStatusReducer,
    initialLoginStatus,
  );
  const {
    mode,
    phone,
    password,
    showPassword,
    phoneError,
    error,
    smsCaptchaCode,
    captchaInput,
  } = form;
  const { submitting, smsSending, smsCooldown, captcha, captchaLoading } =
    status;
  const requiresSMSCaptcha = mode === 'register';
  const [canReturnToChart, setCanReturnToChart] = useState(false);

  useEffect(() => {
    const expiresAt = guestPreviewExpiresAt();
    if (!expiresAt) return;
    setCanReturnToChart(true);
    const timeout = window.setTimeout(
      () => setCanReturnToChart(false),
      Math.max(0, expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, []);

  useEffect(() => {
    if (!loading && user) {
      router.replace(readLoginRedirect('/'));
    }
  }, [loading, user, router]);

  const refreshCaptcha = useCallback(async () => {
    statusDispatch({ type: 'setFlag', field: 'captchaLoading', value: true });
    statusDispatch({ type: 'setCaptcha', value: null });
    formDispatch({ type: 'setText', field: 'captchaInput', value: '' });
    try {
      const c = await authApi.captcha();
      statusDispatch({ type: 'setCaptcha', value: c });
    } catch {
      formDispatch({
        type: 'setText',
        field: 'error',
        value: t('login.captchaLoadFailed'),
      });
    } finally {
      statusDispatch({
        type: 'setFlag',
        field: 'captchaLoading',
        value: false,
      });
    }
  }, [t]);

  useEffect(() => {
    void refreshCaptcha();
  }, [refreshCaptcha]);

  const switchMode = (nextMode: AuthMode) => {
    formDispatch({ type: 'switchMode', mode: nextMode });
    void refreshCaptcha();
  };

  useEffect(() => {
    if (smsCooldown <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      statusDispatch({ type: 'tickCooldown' });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [smsCooldown]);

  const validatePhone = () => {
    const normalizedPhone = normalizePhoneNumber(phone);
    if (!isValidMainlandChinaPhone(normalizedPhone)) {
      formDispatch({
        type: 'setText',
        field: 'phoneError',
        value: t('login.invalidPhone'),
      });
      return null;
    }
    return normalizedPhone;
  };

  const handleSendSMSCaptcha = async () => {
    if (smsSending || submitting || captchaLoading) return;
    formDispatch({ type: 'clearErrors' });

    const normalizedPhone = validatePhone();
    if (!normalizedPhone) {
      return;
    }
    if (!captcha) {
      formDispatch({
        type: 'setText',
        field: 'error',
        value: t('login.captchaNotLoaded'),
      });
      return;
    }
    if (!captchaInput.trim()) {
      formDispatch({
        type: 'setText',
        field: 'error',
        value: t('login.enterImageCaptcha'),
      });
      return;
    }

    statusDispatch({ type: 'setFlag', field: 'smsSending', value: true });
    try {
      await authApi.sendSMSCaptcha(
        1,
        normalizedPhone,
        captcha.token,
        captchaInput,
      );
      statusDispatch({ type: 'setCooldown', value: 180 });
      formDispatch({ type: 'setText', field: 'error', value: '' });
    } catch (err) {
      formDispatch({
        type: 'setText',
        field: 'error',
        value: err instanceof Error ? err.message : t('login.smsSendFailed'),
      });
    } finally {
      statusDispatch({ type: 'setFlag', field: 'smsSending', value: false });
      await refreshCaptcha();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || smsSending || (!requiresSMSCaptcha && captchaLoading))
      return;
    formDispatch({ type: 'clearErrors' });

    const normalizedPhone = validatePhone();
    if (!normalizedPhone) {
      return;
    }
    if (!requiresSMSCaptcha && !captcha) {
      formDispatch({
        type: 'setText',
        field: 'error',
        value: t('login.captchaNotLoaded'),
      });
      return;
    }
    if (requiresSMSCaptcha && !smsCaptchaCode.trim()) {
      formDispatch({
        type: 'setText',
        field: 'error',
        value: t('login.enterSmsCaptcha'),
      });
      return;
    }

    statusDispatch({ type: 'setFlag', field: 'submitting', value: true });
    try {
      if (mode === 'register') {
        await register(normalizedPhone, password, smsCaptchaCode.trim());
      } else {
        await login(normalizedPhone, password, captcha!.token, captchaInput);
      }
      router.replace(readLoginRedirect('/'));
    } catch (err) {
      formDispatch({
        type: 'setText',
        field: 'error',
        value: err instanceof Error ? err.message : t('login.operationFailed'),
      });
      if (!requiresSMSCaptcha) {
        await refreshCaptcha();
      }
    } finally {
      statusDispatch({ type: 'setFlag', field: 'submitting', value: false });
    }
  };

  const captchaSrc = captcha
    ? `data:image/svg+xml;utf8,${encodeURIComponent(captcha.svg)}`
    : null;

  return (
    <div className="lf-auth" data-mode={mode}>
      {canReturnToChart && !user && (
        <Button
          type="button"
          variant="ghost"
          className="lf-auth-return"
          icon={<ArrowLeft size={17} aria-hidden="true" />}
          disabled={submitting || smsSending}
          onClick={() => router.replace('/')}
        >
          {t('letfate.returnToChart')}
        </Button>
      )}
      <div className="lf-auth-language">
        <LanguageSwitcher />
      </div>

      <div className="lf-auth-layout">
        <LoginHeader />
        <div className="ui-page ui-login">
          <div className="ui-block">
            <ModeTabs mode={mode} onSwitch={switchMode} />

            <form onSubmit={handleSubmit} className="ui-block">
              <PhoneField
                value={phone}
                error={phoneError}
                onChange={(value) =>
                  formDispatch({ type: 'setText', field: 'phone', value })
                }
                onErrorChange={(value) =>
                  formDispatch({ type: 'setText', field: 'phoneError', value })
                }
              />
              <PasswordField
                value={password}
                visible={showPassword}
                onChange={(value) =>
                  formDispatch({ type: 'setText', field: 'password', value })
                }
                onVisibilityChange={(value) =>
                  formDispatch({ type: 'setShowPassword', value })
                }
              />
              <CaptchaField
                value={captchaInput}
                captchaSrc={captchaSrc}
                loading={captchaLoading}
                requiresSMSCaptcha={requiresSMSCaptcha}
                onChange={(value) =>
                  formDispatch({
                    type: 'setText',
                    field: 'captchaInput',
                    value,
                  })
                }
                onRefresh={refreshCaptcha}
              />
              {requiresSMSCaptcha ? (
                <SMSCaptchaField
                  value={smsCaptchaCode}
                  sending={smsSending}
                  captchaReady={Boolean(captcha)}
                  captchaLoading={captchaLoading}
                  cooldown={smsCooldown}
                  onChange={(value) =>
                    formDispatch({
                      type: 'setText',
                      field: 'smsCaptchaCode',
                      value,
                    })
                  }
                  onSend={handleSendSMSCaptcha}
                />
              ) : null}

              {error && (
                <p role="alert" className="text-sm text-error">
                  {error}
                </p>
              )}

              <SubmitButton
                mode={mode}
                submitting={submitting}
                captchaReady={Boolean(captcha) && !captchaLoading}
                requiresSMSCaptcha={requiresSMSCaptcha}
                smsCaptchaCode={smsCaptchaCode}
              />
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

function LoginHeader() {
  const { t } = useI18n();
  return (
    <header className="lf-auth-painting">
      <h1>{t('common.brandName')}</h1>
    </header>
  );
}

function ModeTabs({
  mode,
  onSwitch,
}: {
  mode: AuthMode;
  onSwitch: (mode: AuthMode) => void;
}) {
  const { t } = useI18n();

  return (
    <ChoiceGroup
      title={t('common.login')}
      hideTitle
      value={mode}
      options={AUTH_MODES.map(([value, key]) => ({ value, label: t(key) }))}
      onChange={onSwitch}
    />
  );
}

function PhoneField({
  value,
  error,
  onChange,
  onErrorChange,
}: {
  value: string;
  error: string;
  onChange: (value: string) => void;
  onErrorChange: (value: string) => void;
}) {
  const { t } = useI18n();

  return (
    <div>
      <label htmlFor="auth-phone" className="block text-sm text-muted mb-1.5">
        {t('login.phone')}
      </label>
      <Input
        id="auth-phone"
        type="tel"
        inputMode="numeric"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          if (error) onErrorChange('');
        }}
        onBlur={() => {
          const normalizedPhone = normalizePhoneNumber(value);
          if (value && !isValidMainlandChinaPhone(normalizedPhone)) {
            onErrorChange(t('login.invalidPhone'));
            return;
          }
          if (value) onChange(normalizedPhone);
        }}
        required
        autoComplete="tel"
        aria-invalid={!!error}
      />
      {error ? <p className="text-sm text-error mt-1">{error}</p> : null}
    </div>
  );
}

function PasswordField({
  value,
  visible,
  onChange,
  onVisibilityChange,
}: {
  value: string;
  visible: boolean;
  onChange: (value: string) => void;
  onVisibilityChange: (value: boolean) => void;
}) {
  const { t } = useI18n();

  return (
    <div>
      <label
        htmlFor="auth-password"
        className="block text-sm text-muted mb-1.5"
      >
        {t('login.password')}
      </label>
      <div className="relative">
        <Input
          id="auth-password"
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
          minLength={8}
          className="ui-password"
          placeholder={t('login.passwordPlaceholder')}
        />
        <IconButton
          type="button"
          onClick={() => onVisibilityChange(!visible)}
          className="absolute right-0 top-0"
          label={visible ? t('login.hidePassword') : t('login.showPassword')}
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </IconButton>
      </div>
    </div>
  );
}

function CaptchaField({
  value,
  captchaSrc,
  loading,
  requiresSMSCaptcha,
  onChange,
  onRefresh,
}: {
  value: string;
  captchaSrc: string | null;
  loading: boolean;
  requiresSMSCaptcha: boolean;
  onChange: (value: string) => void;
  onRefresh: () => void;
}) {
  const { t } = useI18n();

  return (
    <div>
      <label htmlFor="auth-captcha" className="block text-sm text-muted mb-1.5">
        {requiresSMSCaptcha ? t('login.imageCaptcha') : t('login.captcha')}
      </label>
      <div className="flex items-center gap-2">
        <div className="shrink-0 h-12 w-[min(36vw,140px)] rounded-xl overflow-hidden flex items-center justify-center">
          {captchaSrc ? (
            <img
              src={captchaSrc}
              alt={t('login.captchaAlt')}
              className="h-full w-full select-none pointer-events-none"
              draggable={false}
            />
          ) : (
            <Loader2 size={14} className="animate-spin text-muted" />
          )}
        </div>
        <Input
          id="auth-captcha"
          type="text"
          disabled={loading || !captchaSrc}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required={!requiresSMSCaptcha}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="flex-1"
        />
        <IconButton
          onClick={onRefresh}
          disabled={loading}
          label={t('login.refreshCaptcha')}
        >
          <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
        </IconButton>
      </div>
      {requiresSMSCaptcha ? (
        <p className="mt-1 text-sm text-muted">{t('login.captchaBeforeSms')}</p>
      ) : null}
    </div>
  );
}

function SMSCaptchaField({
  value,
  sending,
  captchaReady,
  captchaLoading,
  cooldown,
  onChange,
  onSend,
}: {
  value: string;
  sending: boolean;
  captchaReady: boolean;
  captchaLoading: boolean;
  cooldown: number;
  onChange: (value: string) => void;
  onSend: () => void;
}) {
  const { t } = useI18n();

  return (
    <div>
      <label htmlFor="auth-sms" className="block text-sm text-muted mb-1.5">
        {t('login.smsCaptcha')}
      </label>
      <div className="flex items-center gap-2">
        <Input
          id="auth-sms"
          type="text"
          inputMode="numeric"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
          autoComplete="one-time-code"
          className="flex-1"
          placeholder={t('login.smsPlaceholder')}
        />
        <Button
          type="button"
          variant="secondary"
          className="max-w-1/2"
          onClick={onSend}
          loading={sending}
          disabled={captchaLoading || !captchaReady || cooldown > 0}
        >
          {cooldown > 0
            ? t('common.secondsLaterResend', { seconds: cooldown })
            : t('login.sendCaptcha')}
        </Button>
      </div>
    </div>
  );
}

function SubmitButton({
  mode,
  submitting,
  captchaReady,
  requiresSMSCaptcha,
  smsCaptchaCode,
}: {
  mode: AuthMode;
  submitting: boolean;
  captchaReady: boolean;
  requiresSMSCaptcha: boolean;
  smsCaptchaCode: string;
}) {
  const { t } = useI18n();
  const disabled =
    submitting ||
    (!requiresSMSCaptcha && !captchaReady) ||
    (requiresSMSCaptcha && !smsCaptchaCode.trim());

  return (
    <Button type="submit" disabled={disabled} loading={submitting}>
      {mode === 'register' ? t('login.submitRegister') : t('login.submitLogin')}
    </Button>
  );
}
