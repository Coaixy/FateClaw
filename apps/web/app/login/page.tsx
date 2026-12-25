'use client';

import { Suspense, useEffect, useReducer, useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, ChoiceGroup, IconButton, Input } from '@fateclaw/chat-ui/ui';
import { LanguageSwitcher } from '@/components/language-switcher';
import { authApi, CaptchaChallenge } from '@/features/auth/api';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { registrationInvitesApi } from '@/features/invitations/api';
import { readRegistrationInviteFragment } from '@/features/invitations/links';
import { useI18n } from '@/lib/i18n';
import { readLoginRedirect } from '@/lib/auth-redirect';
import { isValidMainlandChinaPhone, normalizePhoneNumber } from '@/lib/phone';
import { Loader2, RefreshCw, Eye, EyeOff } from 'lucide-react';

type AuthMode = 'login' | 'register';

const AUTH_MODES: ReadonlyArray<readonly [AuthMode, string]> = [
  ['login', 'login.authModes.login'],
  ['register', 'login.authModes.register'],
];

/**
 * 登录/注册表单中「用户可编辑 + 即时校验提示」的一组状态。
 *
 * 它们在切换登录注册、重新校验时经常被一起清空，故合并为一个 reducer。
 */
interface LoginFormState {
  mode: AuthMode;
  phone: string;
  password: string;
  showPassword: boolean;
  phoneError: string;
  error: string;
  smsCaptchaCode: string;
  captchaInput: string;
  inviteCode: string;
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
  inviteCode: '',
};

// setText 仅覆盖类型为 string 的字段，保证计算属性写入的类型安全。
type LoginFormAction =
  | {
      type: 'setText';
      field:
        | 'phone'
        | 'password'
        | 'phoneError'
        | 'error'
        | 'smsCaptchaCode'
        | 'captchaInput'
        | 'inviteCode';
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
      // 切换登录/注册时清掉上一模式残留的错误与验证码输入。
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

/**
 * 登录/注册表单中「异步标记 + 远程拉取 + 倒计时」的一组状态。
 *
 * 这些字段都随提交、发码、验证码刷新等异步流程流转，故与可编辑表单分开成一个 reducer。
 */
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

// setFlag 仅覆盖布尔型的进行中标记，保证计算属性写入的类型安全。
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
      // 前端倒计时每秒自减，到 0 停止；真实冷却仍以后端 Redis TTL 为准。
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
  const [linkedInvite, setLinkedInvite] = useState('');
  const { user, loading, login, register } = useAuth();
  const [form, formDispatch] = useReducer(loginFormReducer, initialLoginForm);
  const [inviteValidation, setInviteValidation] = useState<{
    code: string;
    expiresAt?: string;
    error?: string;
  } | null>(null);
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
    inviteCode,
  } = form;
  const { submitting, smsSending, smsCooldown, captcha, captchaLoading } =
    status;
  const requiresSMSCaptcha = mode === 'register';

  useEffect(() => {
    // Fragments are absent from static HTML, so read them after hydration.
    const syncInvite = () =>
      setLinkedInvite(readRegistrationInviteFragment(window.location.hash));
    syncInvite();
    window.addEventListener('hashchange', syncInvite);
    return () => window.removeEventListener('hashchange', syncInvite);
  }, []);

  useEffect(() => {
    if (!linkedInvite) return;
    formDispatch({ type: 'setText', field: 'inviteCode', value: linkedInvite });
    formDispatch({ type: 'switchMode', mode: 'register' });
  }, [linkedInvite]);

  useEffect(() => {
    const code = inviteCode.trim();
    if (mode !== 'register' || !code) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const preview = await registrationInvitesApi.preview(code);
        if (!cancelled) {
          setInviteValidation({ code, expiresAt: preview.expires_at });
        }
      } catch (err) {
        if (!cancelled) {
          setInviteValidation({
            code,
            error:
              err instanceof Error ? err.message : t('login.inviteInvalid'),
          });
        }
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inviteCode, mode, t]);

  useEffect(() => {
    if (!loading && user) {
      router.replace(readLoginRedirect('/'));
    }
  }, [loading, user, router]);

  const refreshCaptcha = useCallback(async () => {
    statusDispatch({ type: 'setFlag', field: 'captchaLoading', value: true });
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
    // 前端倒计时只负责交互提示，真实冷却仍以后端 Redis TTL 为准。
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
    if (smsSending || submitting) return;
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
    let smsAttempted = false;
    try {
      if (inviteCode.trim()) {
        await registrationInvitesApi.preview(inviteCode.trim());
      }
      smsAttempted = true;
      await authApi.sendSMSCaptcha(
        1,
        normalizedPhone,
        captcha.token,
        captchaInput,
        inviteCode.trim() || undefined,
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
      // SMS submission may consume the CAPTCHA, but invite preview does not.
      if (smsAttempted) await refreshCaptcha();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
        await register(
          normalizedPhone,
          password,
          smsCaptchaCode.trim(),
          inviteCode.trim() || undefined,
        );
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
      // 登录失败或图形码失败都刷新，避免继续使用已经失效的 nonce。
      if (!requiresSMSCaptcha) {
        await refreshCaptcha();
      }
    } finally {
      statusDispatch({ type: 'setFlag', field: 'submitting', value: false });
    }
  };

  // 将 SVG 字符串包装成 data URL 供 <img> 使用：浏览器沙箱渲染，避免 XSS
  const captchaSrc = captcha
    ? `data:image/svg+xml;utf8,${encodeURIComponent(captcha.svg)}`
    : null;

  return (
    <div className="relative min-h-dvh bg-canvas">
      {/* 语言切换是最次要的功能,放右上角,不占页面视觉轴心。 */}
      <div className="absolute right-4 top-4 z-10 sm:right-6 sm:top-6">
        <LanguageSwitcher />
      </div>

      <div className="flex min-h-dvh items-center justify-center px-5 pt-20 pb-10">
        <div className="ui-page ui-login">
          <LoginHeader />

          <div className="ui-block">
            <ModeTabs mode={mode} onSwitch={switchMode} />

            <form onSubmit={handleSubmit} className="ui-block">
              {requiresSMSCaptcha ? (
                <InviteCodeField
                  value={inviteCode}
                  disabled={smsSending || submitting}
                  validation={
                    inviteValidation?.code === inviteCode.trim()
                      ? inviteValidation
                      : null
                  }
                  onChange={(value) => {
                    formDispatch({
                      type: 'setText',
                      field: 'inviteCode',
                      value,
                    });
                    formDispatch({
                      type: 'setText',
                      field: 'error',
                      value: '',
                    });
                  }}
                />
              ) : null}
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
                captchaReady={Boolean(captcha)}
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
    <h1 className="text-center text-2xl font-semibold">
      {t('common.brandName')}
    </h1>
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

function InviteCodeField({
  value,
  disabled,
  validation,
  onChange,
}: {
  value: string;
  disabled: boolean;
  validation: { expiresAt?: string; error?: string } | null;
  onChange: (value: string) => void;
}) {
  const { t, formatDate } = useI18n();

  return (
    <div>
      <label
        htmlFor="registration-invite"
        className="mb-1.5 block text-sm text-muted"
      >
        {t('login.inviteCode')}
      </label>
      <Input
        id="registration-invite"
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-describedby="registration-invite-hint"
        aria-invalid={Boolean(validation?.error)}
        placeholder={t('login.invitePlaceholder')}
      />
      <p
        id="registration-invite-hint"
        aria-live="polite"
        className={`mt-1 text-sm leading-5 ${validation?.error ? 'text-error' : 'text-muted'}`}
      >
        {validation?.error ??
          (validation?.expiresAt
            ? t('login.inviteValid', {
                expiresAt: formatDate(validation.expiresAt, {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              })
            : null)}
      </p>
      {value.trim() ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange('')}
          className="mt-1 text-sm text-primary hover:underline disabled:opacity-60"
        >
          {t('login.clearInvite')}
        </button>
      ) : null}
    </div>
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
