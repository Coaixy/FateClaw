'use client';

import {
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { LucideIcon } from 'lucide-react';

interface WorkspaceTab {
  id: string;
  label: string;
  accessibleLabel?: string;
  icon: LucideIcon;
  content: ReactNode;
}

export function WorkspaceTabs({
  label,
  tabs,
}: {
  label: string;
  tabs: readonly [WorkspaceTab, ...WorkspaceTab[]];
}) {
  const id = useId();
  const [activeTab, setActiveTab] = useState(tabs[0].id);
  const [direction, setDirection] = useState(0);
  const activeIndex = tabs.findIndex((tab) => tab.id === activeTab);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useLayoutEffect(() => {
    const syncFromHash = () => {
      const hash = window.location.hash.slice(1);
      const nextTab = tabs.find((tab) => tab.id === hash);
      if (nextTab) {
        setActiveTab(nextTab.id);
      } else if (!hash) {
        setActiveTab(tabs[0].id);
      }
    };

    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    window.addEventListener('popstate', syncFromHash);
    return () => {
      window.removeEventListener('hashchange', syncFromHash);
      window.removeEventListener('popstate', syncFromHash);
    };
  }, [tabs]);

  function selectTab(tabId: string) {
    if (tabId === activeTab) return;
    setDirection(
      Math.sign(tabs.findIndex((tab) => tab.id === tabId) - activeIndex),
    );
    setActiveTab(tabId);
    const url = new URL(window.location.href);
    url.hash = tabId;
    window.history.replaceState(window.history.state, '', url);
  }

  function handleKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowLeft':
        nextIndex = (index - 1 + tabs.length) % tabs.length;
        break;
      case 'ArrowRight':
        nextIndex = (index + 1) % tabs.length;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    selectTab(tabs[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  }

  return (
    <div className="ui-tab-view">
      <div className="ui-tab-rail">
        <div
          role="tablist"
          aria-label={label}
          className="ui-tab-list"
          style={{
            gridTemplateColumns: 'repeat(' + tabs.length + ',minmax(0,1fr))',
          }}
        >
          {tabs.map(
            (
              { id: tabId, label: tabLabel, accessibleLabel, icon: Icon },
              index,
            ) => {
              const active = activeTab === tabId;
              return (
                <button
                  key={tabId}
                  ref={(node) => {
                    tabRefs.current[index] = node;
                  }}
                  type="button"
                  role="tab"
                  aria-label={accessibleLabel}
                  id={`${id}-tab-${tabId}`}
                  aria-controls={`${id}-panel-${tabId}`}
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => selectTab(tabId)}
                  onKeyDown={(event) => handleKeyDown(event, index)}
                  className="ui-tab"
                >
                  <Icon aria-hidden="true" size={18} strokeWidth={1.7} />
                  {tabLabel}
                </button>
              );
            },
          )}
          <span
            aria-hidden="true"
            className="ui-tab-marker"
            style={{
              width: 100 / tabs.length + '%',
              transform: 'translateX(' + 100 * activeIndex + '%)',
            }}
          />
        </div>
      </div>

      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${id}-panel-${tab.id}`}
          aria-labelledby={`${id}-tab-${tab.id}`}
          hidden={activeTab !== tab.id}
          tabIndex={0}
          className="ui-tab-panel ui-surface"
          data-from={
            direction < 0 ? 'left' : direction > 0 ? 'right' : undefined
          }
        >
          {/* Keep panels mounted so switching tabs preserves form drafts and in-flight actions. */}
          {tab.content}
        </div>
      ))}
    </div>
  );
}
