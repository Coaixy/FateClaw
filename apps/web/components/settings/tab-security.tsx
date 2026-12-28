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
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { useToast } from '@fateclaw/chat-ui/lib/use-toast';

type SecurityMode = 'change' | 'recover';

interface PasswordInputProps {
  label: string;
  current?: boolean;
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

interface RecoverFormState {
  captcha: CaptchaChallenge | null;
  captchaInput: string;
  captchaLoading: boolean;
  smsCode: string;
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

function recoverFormReducer(
  state: RecoverFormState,
  action: RecoverFormAction,
): RecoverFormState {
  switch (action.type) {
    case 'field':
      return { ...state, [action.name]: action.value };
    case 'captchaLoading':
      return {
        ...state,
        captchaLoading: true,
        captcha: null,
        captchaInput: '',
      };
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
  current,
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
          autoComplete={current ? 'current-password' : 'new-password'}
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
  const [settingPassword, setSettingPassword] = useState(false);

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

  function returnToCode() {
    setSettingPassword(false);
    dispatchRecover({ type: 'error', value: '' });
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
    if (!/^\d{6}$/.test(smsCode)) {
      setSettingPassword(false);
      dispatchRecover({
        type: 'error',
        value: t('pages.profile.enterSmsCaptcha'),
      });
      return;
    }
    if (!settingPassword) {
      setSettingPassword(true);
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
      setSettingPassword(false);
      setMode('change');
      toast('success', t('pages.profile.passwordReset'));
    } catch (error) {
      if (error instanceof Error && /验证码|短信/.test(error.message)) {
        setSettingPassword(false);
        dispatchRecover({ type: 'field', name: 'smsCode', value: '' });
      }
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
                if (changeSubmitting || recoverSubmitting || smsSending) return;
                setMode(value);
                returnToCode();
                dispatchChange({ type: 'resetSecret' });
                dispatchChange({ type: 'error', value: '' });
                dispatchRecover({ type: 'resetSecret' });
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
                    current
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
            <form
              key={settingPassword ? 'password' : 'code'}
              className="space-y-4"
              onSubmit={handleResetPassword}
            >
              <InlineMessage message={recoverError} />
              {!settingPassword ? (
                <>
                  <div className="lf-code-row">
                    <label className="min-w-0">
                      <span className="mb-1.5 block text-sm font-medium text-muted">
                        {t('pages.profile.imageCaptcha')}
                      </span>
                      <Input
                        value={captchaInput}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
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
                    <button
                      type="button"
                      className="lf-captcha"
                      aria-label={t('pages.profile.refreshImageCaptcha')}
                      title={t('pages.profile.refreshImageCaptcha')}
                      onClick={() => void refreshCaptcha()}
                      disabled={captchaLoading || smsSending}
                    >
                      {captchaSrc ? (
                        <img
                          src={captchaSrc}
                          alt={t('pages.profile.captchaAlt')}
                        />
                      ) : (
                        <span>
                          {t(
                            captchaLoading
                              ? 'common.loading'
                              : 'pages.profile.captchaUnloaded',
                          )}
                        </span>
                      )}
                      <RefreshCw
                        size={16}
                        aria-hidden="true"
                        className={captchaLoading ? 'animate-spin' : ''}
                      />
                    </button>
                  </div>
                  <div className="lf-code-row">
                    <label className="min-w-0">
                      <span className="mb-1.5 block text-sm font-medium text-muted">
                        {t('pages.profile.smsCaptcha')}
                      </span>
                      <Input
                        value={smsCode}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        onChange={(event) =>
                          dispatchRecover({
                            type: 'field',
                            name: 'smsCode',
                            value: event.target.value
                              .replace(/\D/g, '')
                              .slice(0, 6),
                          })
                        }
                        placeholder={t('pages.profile.smsCaptchaPlaceholder')}
                      />
                    </label>
                    <Button
                      type="button"
                      variant="secondary"
                      className="whitespace-nowrap"
                      loading={smsSending}
                      onClick={() => void handleSendSMSCaptcha()}
                      disabled={
                        !canUsePhoneSecurity ||
                        smsSending ||
                        smsCooldown > 0 ||
                        captchaLoading ||
                        !captcha ||
                        !captchaInput.trim()
                      }
                    >
                      {smsCooldown > 0
                        ? smsCooldown + 's'
                        : t('pages.profile.sendCaptcha')}
                    </Button>
                  </div>
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={smsSending || smsCode.length !== 6}
                  >
                    {t('common.next')}
                  </Button>
                </>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <PasswordInput
                      label={t('pages.profile.newPassword')}
                      placeholder={t('pages.profile.newPasswordPlaceholder')}
                      hideLabel={t('pages.profile.hidePassword')}
                      showLabel={t('pages.profile.showPassword')}
                      value={recoverPassword}
                      onChange={(value) =>
                        dispatchRecover({
                          type: 'field',
                          name: 'password',
                          value,
                        })
                      }
                      disabled={recoverSubmitting}
                    />
                    <PasswordInput
                      label={t('pages.profile.confirmNewPassword')}
                      placeholder={t(
                        'pages.profile.confirmNewPasswordPlaceholder',
                      )}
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

                  <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={recoverSubmitting}
                      onClick={returnToCode}
                    >
                      {t('letfate.back')}
                    </Button>
                    <Button
                      type="submit"
                      loading={recoverSubmitting}
                      disabled={!canUsePhoneSecurity || recoverSubmitting}
                    >
                      {t('pages.profile.resetPassword')}
                    </Button>
                  </div>
                </>
              )}
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
