'use client';

import { Eye, EyeOff, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Button, ChoiceGroup, IconButton, Input } from '@fateclaw/chat-ui/ui';
import {
  useCallback,
  useId,
  useEffect,
  useReducer,
  useState,
  type FormEvent,
} from 'react';

import { authApi, type CaptchaChallenge } from '@/features/auth/api';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { buildLoginHref } from '@/lib/auth-redirect';
import { setAuthToken } from '@/lib/auth-scoped-cache';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/use-toast';

type SecurityMode = 'change' | 'recover';

interface PasswordInputProps {
  label: string;
  placeholder: string;
  hideLabel: string;
  showLabel: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

const PASSWORD_MIN_LENGTH = 8;

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** 修改密码表单态：当前/新/确认密码及错误与提交状态。 */
interface ChangeFormState {
  currentPassword: string;
  nextPassword: string;
  confirmPassword: string;
  error: string;
  submitting: boolean;
}

type ChangeFormAction =
  | {
      type: 'field';
      name: 'currentPassword' | 'nextPassword' | 'confirmPassword';
      value: string;
    }
  | { type: 'error'; value: string }
  | { type: 'submitting'; value: boolean }
  | { type: 'resetSecret' };

const initialChangeForm: ChangeFormState = {
  currentPassword: '',
  nextPassword: '',
  confirmPassword: '',
  error: '',
  submitting: false,
};

/** 修改密码表单归约器；resetSecret 在改密成功后清空三处密码输入。 */
function changeFormReducer(
  state: ChangeFormState,
  action: ChangeFormAction,
): ChangeFormState {
  switch (action.type) {
    case 'field':
      return { ...state, [action.name]: action.value };
    case 'error':
      return { ...state, error: action.value };
    case 'submitting':
      return { ...state, submitting: action.value };
    case 'resetSecret':
      return {
        ...state,
        currentPassword: '',
        nextPassword: '',
        confirmPassword: '',
      };
  }
}

/** 找回密码表单态：图形验证码、短信验证码与新密码等。 */
interface RecoverFormState {
  captcha: CaptchaChallenge | null;
  captchaInput: string;
  captchaLoading: boolean;
  smsCode: string;
  /** 前端短信冷却秒数，仅用于交互反馈，真实冷却以后端为准。 */
  smsCooldown: number;
  smsSending: boolean;
  password: string;
  confirmPassword: string;
  error: string;
  submitting: boolean;
}

type RecoverFormAction =
  | {
      type: 'field';
      name: 'captchaInput' | 'smsCode' | 'password' | 'confirmPassword';
      value: string;
    }
  | { type: 'captchaLoading' }
  | { type: 'captchaLoaded'; captcha: CaptchaChallenge }
  | { type: 'captchaLoadEnd' }
  | { type: 'error'; value: string }
  | { type: 'sending'; value: boolean }
  | { type: 'cooldown'; value: number }
  | { type: 'cooldownTick' }
  | { type: 'submitting'; value: boolean }
  | { type: 'resetSecret' };

const initialRecoverForm: RecoverFormState = {
  captcha: null,
  captchaInput: '',
  captchaLoading: false,
  smsCode: '',
  smsCooldown: 0,
  smsSending: false,
  password: '',
  confirmPassword: '',
  error: '',
  submitting: false,
};

/**
 * 找回密码表单归约器。
 *
 * captchaLoading 开始刷新图形验证码时同时清空已输入的验证码（对应原先
 * setCaptchaLoading(true)+setCaptchaInput('')）；cooldownTick 用于每秒递减冷却；
 * resetSecret 在重置成功后清空短信码与新密码。
 */
function recoverFormReducer(
  state: RecoverFormState,
  action: RecoverFormAction,
): RecoverFormState {
  switch (action.type) {
    case 'field':
      return { ...state, [action.name]: action.value };
    case 'captchaLoading':
      return { ...state, captchaLoading: true, captchaInput: '' };
    case 'captchaLoaded':
      return { ...state, captcha: action.captcha };
    case 'captchaLoadEnd':
      return { ...state, captchaLoading: false };
    case 'error':
      return { ...state, error: action.value };
    case 'sending':
      return { ...state, smsSending: action.value };
    case 'cooldown':
      return { ...state, smsCooldown: action.value };
    case 'cooldownTick':
      return {
        ...state,
        smsCooldown: state.smsCooldown <= 1 ? 0 : state.smsCooldown - 1,
      };
    case 'submitting':
      return { ...state, submitting: action.value };
    case 'resetSecret':
      return { ...state, smsCode: '', password: '', confirmPassword: '' };
  }
}

function PasswordInput({
  label,
  placeholder,
  hideLabel,
  showLabel,
  value,
  onChange,
  disabled = false,
}: PasswordInputProps) {
  const [showPassword, setShowPassword] = useState(false);
  const id = useId();

  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-sm font-medium text-muted"
      >
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          type={showPassword ? 'text' : 'password'}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="ui-password"
          placeholder={placeholder}
        />
        <IconButton
          onClick={() => setShowPassword((current) => !current)}
          disabled={disabled}
          className="absolute right-0 top-0"
          label={showPassword ? hideLabel : showLabel}
        >
          {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
        </IconButton>
      </div>
    </div>
  );
}

function InlineMessage({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-error/20 bg-error/10 px-3 py-2 text-sm leading-relaxed text-error"
    >
      {message}
    </div>
  );
}

export function TabSecurity() {
  const { user, refresh, logout } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useI18n();
  const [choice, setMode] = useState<SecurityMode>('change');

  const [change, dispatchChange] = useReducer(
    changeFormReducer,
    initialChangeForm,
  );
  const {
    currentPassword,
    nextPassword,
    confirmPassword,
    error: changeError,
    submitting: changeSubmitting,
  } = change;

  const [recover, dispatchRecover] = useReducer(
    recoverFormReducer,
    initialRecoverForm,
  );
  const {
    captcha,
    captchaInput,
    captchaLoading,
    smsCode,
    smsCooldown,
    smsSending,
    password: recoverPassword,
    confirmPassword: recoverConfirmPassword,
    error: recoverError,
    submitting: recoverSubmitting,
  } = recover;

  const phone = user?.phone_masked ?? user?.phone ?? '';
  const phoneVerified = user?.phone_verified ?? false;
  const canChangePassword = user?.has_password ?? true;
  const canUsePhoneSecurity = Boolean(phone && phoneVerified);
  const mode = !canUsePhoneSecurity
    ? 'change'
    : canChangePassword
      ? choice
      : 'recover';
  const phoneStatusLabel = !phone
    ? t('pages.profile.statusUnbound')
    : phoneVerified
      ? t('pages.profile.statusVerified')
      : t('pages.profile.phoneWaiting');
  const refreshCaptcha = useCallback(async () => {
    dispatchRecover({ type: 'captchaLoading' });
    try {
      const challenge = await authApi.captcha();
      dispatchRecover({ type: 'captchaLoaded', captcha: challenge });
    } catch (error) {
      dispatchRecover({
        type: 'error',
        value: getErrorMessage(error, t('login.captchaLoadFailed')),
      });
    } finally {
      dispatchRecover({ type: 'captchaLoadEnd' });
    }
  }, [t]);

  useEffect(() => {
    if (mode === 'recover') {
      void refreshCaptcha();
    }
  }, [mode, refreshCaptcha]);

  useEffect(() => {
    if (smsCooldown <= 0) return;
    // 前端倒计时只负责交互反馈，真实发送冷却仍以后端 Redis 为准。
    const timer = window.setInterval(() => {
      dispatchRecover({ type: 'cooldownTick' });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [smsCooldown]);

  function validatePasswordPair(
    password: string,
    confirmation: string,
  ): string | null {
    if (password.length < PASSWORD_MIN_LENGTH) {
      return t('pages.profile.passwordMin', { min: PASSWORD_MIN_LENGTH });
    }
    if (password !== confirmation) {
      return t('pages.profile.passwordMismatch');
    }
    return null;
  }

  async function handleChangePassword(event: FormEvent) {
    event.preventDefault();
    dispatchChange({ type: 'error', value: '' });

    if (!canChangePassword) {
      dispatchChange({
        type: 'error',
        value: t('pages.profile.passwordNotSet'),
      });
      return;
    }
    if (!currentPassword) {
      dispatchChange({
        type: 'error',
        value: t('pages.profile.enterCurrentPassword'),
      });
      return;
    }
    const validationError = validatePasswordPair(nextPassword, confirmPassword);
    if (validationError) {
      dispatchChange({ type: 'error', value: validationError });
      return;
    }

    dispatchChange({ type: 'submitting', value: true });
    try {
      await authApi.changePassword(currentPassword, nextPassword);
      dispatchChange({ type: 'resetSecret' });
      // A normal password change revokes the session. SMS recovery, below,
      // returns a replacement token and keeps its separate refresh flow.
      logout();
      toast('success', t('pages.profile.passwordUpdated'));
      router.replace(buildLoginHref());
    } catch (error) {
      dispatchChange({
        type: 'error',
        value: getErrorMessage(error, t('pages.profile.changePasswordFailed')),
      });
    } finally {
      dispatchChange({ type: 'submitting', value: false });
    }
  }

  async function handleSendSMSCaptcha() {
    dispatchRecover({ type: 'error', value: '' });
    if (!canUsePhoneSecurity) {
      dispatchRecover({
        type: 'error',
        value: phone
          ? t('pages.profile.phoneNotVerified')
          : t('pages.profile.accountPhoneUnbound'),
      });
      return;
    }
    if (!captcha) {
      dispatchRecover({
        type: 'error',
        value: t('pages.profile.loadCaptchaFirst'),
      });
      return;
    }
    if (!captchaInput.trim()) {
      dispatchRecover({
        type: 'error',
        value: t('pages.profile.enterImageCaptcha'),
      });
      return;
    }

    dispatchRecover({ type: 'sending', value: true });
    try {
      await authApi.sendCurrentUserSMSCaptcha(
        captcha.token,
        captchaInput.trim(),
      );
      dispatchRecover({ type: 'cooldown', value: 180 });
      toast('success', t('pages.profile.smsSent'));
    } catch (error) {
      dispatchRecover({
        type: 'error',
        value: getErrorMessage(error, t('pages.profile.smsSendFailed')),
      });
    } finally {
      dispatchRecover({ type: 'sending', value: false });
      await refreshCaptcha();
    }
  }

  async function handleResetPassword(event: FormEvent) {
    event.preventDefault();
    dispatchRecover({ type: 'error', value: '' });

    if (!canUsePhoneSecurity) {
      dispatchRecover({
        type: 'error',
        value: phone
          ? t('pages.profile.phoneNotVerified')
          : t('pages.profile.accountPhoneUnbound'),
      });
      return;
    }
    if (!smsCode.trim()) {
      dispatchRecover({
        type: 'error',
        value: t('pages.profile.enterSmsCaptcha'),
      });
      return;
    }
    const validationError = validatePasswordPair(
      recoverPassword,
      recoverConfirmPassword,
    );
    if (validationError) {
      dispatchRecover({ type: 'error', value: validationError });
      return;
    }

    dispatchRecover({ type: 'submitting', value: true });
    try {
      const response = await authApi.resetCurrentUserPassword(
        recoverPassword,
        smsCode.trim(),
      );
      setAuthToken(response.token);
      await refresh();
      dispatchRecover({ type: 'resetSecret' });
      toast('success', t('pages.profile.passwordReset'));
    } catch (error) {
      dispatchRecover({
        type: 'error',
        value: getErrorMessage(error, t('pages.profile.resetPasswordFailed')),
      });
    } finally {
      dispatchRecover({ type: 'submitting', value: false });
    }
  }

  const captchaSrc = captcha
    ? `data:image/svg+xml;utf8,${encodeURIComponent(captcha.svg)}`
    : null;

  return (
    <section>
      <div className="ui-form">
        <div className="flex justify-between items-center gap-3">
          <span>{phone || t('pages.profile.phone')}</span>
          <span className="ui-muted">{phoneStatusLabel}</span>
        </div>
        <div className="ui-block">
          {canChangePassword && canUsePhoneSecurity && (
            <ChoiceGroup
              hideTitle
              title={t('pages.profile.passwordOperation')}
              value={mode}
              options={(['change', 'recover'] as const).map((value) => ({
                value,
                label: t(
                  value === 'change'
                    ? 'pages.profile.changePassword'
                    : 'pages.profile.recoverPassword',
                ),
              }))}
              onChange={(value) => {
                setMode(value);
                dispatchChange({ type: 'error', value: '' });
                dispatchRecover({ type: 'error', value: '' });
              }}
            />
          )}
          {!canChangePassword && !canUsePhoneSecurity ? (
            <p className="ui-muted">{t('pages.profile.passwordNotSet')}</p>
          ) : mode === 'change' ? (
            <form className="space-y-4" onSubmit={handleChangePassword}>
              <InlineMessage message={changeError} />
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <PasswordInput
                    label={t('pages.profile.currentPassword')}
                    placeholder={t('pages.profile.currentPasswordPlaceholder')}
                    hideLabel={t('pages.profile.hidePassword')}
                    showLabel={t('pages.profile.showPassword')}
                    value={currentPassword}
                    onChange={(value) =>
                      dispatchChange({
                        type: 'field',
                        name: 'currentPassword',
                        value,
                      })
                    }
                    disabled={changeSubmitting || !canChangePassword}
                  />
                </div>
                <PasswordInput
                  label={t('pages.profile.newPassword')}
                  placeholder={t('pages.profile.newPasswordPlaceholder')}
                  hideLabel={t('pages.profile.hidePassword')}
                  showLabel={t('pages.profile.showPassword')}
                  value={nextPassword}
                  onChange={(value) =>
                    dispatchChange({
                      type: 'field',
                      name: 'nextPassword',
                      value,
                    })
                  }
                  disabled={changeSubmitting || !canChangePassword}
                />
                <PasswordInput
                  label={t('pages.profile.confirmNewPassword')}
                  placeholder={t('pages.profile.confirmNewPasswordPlaceholder')}
                  hideLabel={t('pages.profile.hidePassword')}
                  showLabel={t('pages.profile.showPassword')}
                  value={confirmPassword}
                  onChange={(value) =>
                    dispatchChange({
                      type: 'field',
                      name: 'confirmPassword',
                      value,
                    })
                  }
                  disabled={changeSubmitting || !canChangePassword}
                />
              </div>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  className="w-full"
                  disabled={changeSubmitting || !canChangePassword}
                >
                  {t('pages.profile.saveNewPassword')}
                </Button>
              </div>
            </form>
          ) : (
            <form className="space-y-4" onSubmit={handleResetPassword}>
              <InlineMessage message={recoverError} />
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium text-muted">
                    {t('pages.profile.imageCaptcha')}
                  </span>
                  <Input
                    value={captchaInput}
                    onChange={(event) =>
                      dispatchRecover({
                        type: 'field',
                        name: 'captchaInput',
                        value: event.target.value,
                      })
                    }
                    disabled={captchaLoading || smsSending}
                    placeholder={t('pages.profile.imageCaptchaPlaceholder')}
                  />
                </label>
                <div className="flex items-center gap-2">
                  <div className="flex h-12 w-[140px] items-center justify-center overflow-hidden rounded-lg border border-hairline bg-canvas">
                    {captchaSrc ? (
                      <img
                        src={captchaSrc}
                        alt={t('pages.profile.captchaAlt')}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <span className="text-sm text-muted">
                        {t('pages.profile.captchaUnloaded')}
                      </span>
                    )}
                  </div>
                  <IconButton
                    onClick={() => void refreshCaptcha()}
                    disabled={captchaLoading}
                    label={t('pages.profile.refreshImageCaptcha')}
                  >
                    <RefreshCw
                      size={17}
                      className={captchaLoading ? 'animate-spin' : ''}
                    />
                  </IconButton>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium text-muted">
                    {t('pages.profile.smsCaptcha')}
                  </span>
                  <Input
                    value={smsCode}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    onChange={(event) =>
                      dispatchRecover({
                        type: 'field',
                        name: 'smsCode',
                        value: event.target.value,
                      })
                    }
                    disabled={recoverSubmitting}
                    placeholder={t('pages.profile.smsCaptchaPlaceholder')}
                  />
                </label>
                <Button
                  type="button"
                  variant="secondary"
                  loading={smsSending}
                  onClick={() => void handleSendSMSCaptcha()}
                  disabled={
                    !canUsePhoneSecurity ||
                    smsSending ||
                    smsCooldown > 0 ||
                    captchaLoading
                  }
                >
                  {smsCooldown > 0
                    ? `${smsCooldown}s`
                    : t('pages.profile.sendCaptcha')}
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <PasswordInput
                  label={t('pages.profile.newPassword')}
                  placeholder={t('pages.profile.newPasswordPlaceholder')}
                  hideLabel={t('pages.profile.hidePassword')}
                  showLabel={t('pages.profile.showPassword')}
                  value={recoverPassword}
                  onChange={(value) =>
                    dispatchRecover({ type: 'field', name: 'password', value })
                  }
                  disabled={recoverSubmitting}
                />
                <PasswordInput
                  label={t('pages.profile.confirmNewPassword')}
                  placeholder={t('pages.profile.confirmNewPasswordPlaceholder')}
                  hideLabel={t('pages.profile.hidePassword')}
                  showLabel={t('pages.profile.showPassword')}
                  value={recoverConfirmPassword}
                  onChange={(value) =>
                    dispatchRecover({
                      type: 'field',
                      name: 'confirmPassword',
                      value,
                    })
                  }
                  disabled={recoverSubmitting}
                />
              </div>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  className="w-full"
                  disabled={!canUsePhoneSecurity || recoverSubmitting}
                >
                  {t('pages.profile.resetPassword')}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
