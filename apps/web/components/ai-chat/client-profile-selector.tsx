'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Loader2, Plus, UserCheck, Users, X } from 'lucide-react';

import { ActionRow } from '@fateclaw/chat-ui/ui';
import { ClientProfileForm } from '@/components/clients/client-profile-form';
import type {
  ClientProfile,
  ClientProfileUpsert,
} from '@/features/chat/client-profiles-api';
import { useClientProfiles } from '@/features/chat/hooks/use-client-profiles';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/use-toast';

/** 下拉中最多展示的最近客户数量，避免列表过长。 */
const RECENT_CLIENT_LIMIT = 8;

/** 拼出客户在下拉项中的生辰摘要，缺省生辰时返回空串。 */
function buildBirthSummary(profile: ClientProfile): string {
  if (!profile.solar_date) return '';
  if (typeof profile.hour === 'number') {
    return `${profile.solar_date} ${String(profile.hour).padStart(2, '0')}:${String(
      profile.minute ?? 0,
    ).padStart(2, '0')}`;
  }
  return profile.solar_date;
}

/**
 * 排盘表单顶部的客户选择器。
 *
 * 展示最近客户下拉与"新建客户"入口；选中客户后通过 `onSelect` 把客户档案回传给排盘弹层，
 * 由弹层负责预填生辰字段并在提交时携带 client_id。选择器自身只负责加载列表、维护选中态与建档。
 *
 * @param props.selectedClientId 当前选中的客户 id；为空表示未关联客户。
 * @param props.onSelect 选中（或清除）客户时的回调，传 null 表示取消关联。
 * @param props.autoSelectClientId 外部带入需自动选中的客户 id；列表加载到匹配档案后自动选中一次。
 * @returns 客户选择器与可选的建档抽屉。
 */
export function ClientProfileSelector({
  selectedClientId,
  onSelect,
  autoSelectClientId,
}: {
  selectedClientId: string | null;
  onSelect: (profile: ClientProfile | null) => void;
  autoSelectClientId?: string | null;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const notify = useCallback(
    (type: 'success' | 'error', message: string) => toast(type, message),
    [toast],
  );
  const { profiles, loading, loadProfiles, create } = useClientProfiles(notify);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  useEffect(() => {
    void loadProfiles().catch(() => {});
  }, [loadProfiles]);

  // 从外部（如客户卡片"发起排盘"）带入的客户：列表加载到匹配档案后自动选中一次，触发生辰预填。
  const autoSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoSelectClientId || autoSelectedRef.current === autoSelectClientId) {
      return;
    }
    if (selectedClientId === autoSelectClientId) {
      autoSelectedRef.current = autoSelectClientId;
      return;
    }
    const match = profiles.find((profile) => profile.id === autoSelectClientId);
    if (match) {
      autoSelectedRef.current = autoSelectClientId;
      onSelect(match);
    }
  }, [autoSelectClientId, profiles, selectedClientId, onSelect]);

  const selectedProfile =
    profiles.find((profile) => profile.id === selectedClientId) ?? null;
  const recentProfiles = profiles.slice(0, RECENT_CLIENT_LIMIT);

  const handlePick = (profile: ClientProfile) => {
    setPickerOpen(false);
    onSelect(profile);
  };

  const handleClear = () => {
    setPickerOpen(false);
    onSelect(null);
  };

  const handleCreate = async (data: ClientProfileUpsert) => {
    const created = await create(data);
    setFormOpen(false);
    toast('success', t('clients.toast.created'));
    // 建档后立即选中该客户，省去用户再次手动选择。
    onSelect(created);
  };

  return (
    <div className="min-w-0">
      <ActionRow
        icon={<Users size={17} />}
        trailing={
          <ChevronDown size={16} className={pickerOpen ? 'rotate-180' : ''} />
        }
        aria-expanded={pickerOpen}
        onClick={() => setPickerOpen((v) => !v)}
        className="bg-surface-soft"
      >
        {selectedProfile?.name ?? t('clients.selector.placeholder')}
      </ActionRow>
      {pickerOpen && (
        <div
          className="ui-picker-list"
          role="group"
          aria-label={t('clients.selector.label')}
        >
          {selectedProfile && (
            <ActionRow onClick={handleClear} icon={<X size={15} />}>
              {t('clients.selector.clear')}
            </ActionRow>
          )}
          {loading && !profiles.length ? (
            <div className="flex gap-2 p-3 text-sm text-muted">
              <Loader2 size={16} className="animate-spin" />
              {t('clients.selector.loading')}
            </div>
          ) : recentProfiles.length === 0 ? (
            <p className="p-3 text-sm text-muted">
              {t('clients.selector.empty')}
            </p>
          ) : (
            recentProfiles.map((profile) => (
              <ActionRow
                key={profile.id}
                onClick={() => handlePick(profile)}
                aria-pressed={profile.id === selectedClientId}
                trailing={
                  profile.id === selectedClientId ? (
                    <UserCheck size={16} />
                  ) : null
                }
              >
                <span className="block truncate">
                  {profile.name}
                  {profile.gender ? '（' + profile.gender + '）' : ''}
                </span>
                <span className="block text-xs text-muted">
                  {buildBirthSummary(profile)}
                </span>
              </ActionRow>
            ))
          )}
          <ActionRow
            icon={<Plus size={16} />}
            onClick={() => {
              setPickerOpen(false);
              setFormOpen(true);
            }}
          >
            {t('clients.selector.create')}
          </ActionRow>
        </div>
      )}
      {formOpen && (
        <ClientProfileForm
          onSave={handleCreate}
          onCancel={() => setFormOpen(false)}
        />
      )}
    </div>
  );
}
