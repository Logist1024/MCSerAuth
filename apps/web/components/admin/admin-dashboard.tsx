'use client';

import {
  hasAdminPermission,
  roleAtLeast,
  type AdminPermission,
  type UserRole,
} from '@mcserauth/shared';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useState, type KeyboardEvent } from 'react';
import { roleLabel } from '@/lib/forum-ui';

// The 13 panels total several thousand lines; lazy-loading keeps the admin
// page's first paint to the dashboard shell + the active panel only.
const ADMIN_PANEL_LOADING = <p className="muted">面板加载中…</p>;
const AdminAnnouncements = dynamic(() => import('./admin-announcements'), {
  loading: () => ADMIN_PANEL_LOADING,
});
const AdminCategories = dynamic(() => import('./admin-categories'), {
  loading: () => ADMIN_PANEL_LOADING,
});
const AdminCaptcha = dynamic(() => import('./admin-captcha'), {
  loading: () => ADMIN_PANEL_LOADING,
});
const AdminGrowth = dynamic(() => import('./admin-growth'), { loading: () => ADMIN_PANEL_LOADING });
const AdminHome = dynamic(() => import('./admin-home'), { loading: () => ADMIN_PANEL_LOADING });
const AdminOverview = dynamic(() => import('./admin-overview'), {
  loading: () => ADMIN_PANEL_LOADING,
});
const AdminPermissionsPanel = dynamic(() => import('./admin-permissions'), {
  loading: () => ADMIN_PANEL_LOADING,
});
const AdminReports = dynamic(() => import('./admin-reports'), {
  loading: () => ADMIN_PANEL_LOADING,
});
const AdminRules = dynamic(() => import('./admin-rules'), { loading: () => ADMIN_PANEL_LOADING });
const AdminServers = dynamic(() => import('./admin-servers'), {
  loading: () => ADMIN_PANEL_LOADING,
});
const AdminSite = dynamic(() => import('./admin-site'), { loading: () => ADMIN_PANEL_LOADING });
const AdminTextures = dynamic(() => import('./admin-textures'), {
  loading: () => ADMIN_PANEL_LOADING,
});
const AdminUsers = dynamic(() => import('./admin-users'), { loading: () => ADMIN_PANEL_LOADING });

interface TabSpec {
  key: string;
  label: string;
  /** Minimum role required to see the tab at all. */
  min: UserRole;
  /** Single delegated capability needed (superadmins hold every capability). */
  capability?: AdminPermission;
  /** Any one of these delegated capabilities is enough. */
  anyOf?: readonly AdminPermission[];
}

const TABS = [
  { key: 'overview', label: '概览', min: 'reviewer' },
  { key: 'reports', label: '举报', min: 'reviewer' },
  { key: 'users', label: '用户', min: 'reviewer' },
  { key: 'textures', label: '纹理', min: 'reviewer' },
  {
    key: 'growth',
    label: '成长台',
    min: 'reviewer',
    anyOf: ['titles.manage', 'banners.manage', 'points.adjust'],
  },
  { key: 'rules', label: '成长规则', min: 'reviewer', capability: 'site.manage' },
  { key: 'home', label: '首页内容', min: 'reviewer', capability: 'site.manage' },
  { key: 'captcha', label: '人机验证', min: 'reviewer', capability: 'site.manage' },
  { key: 'site', label: '站点设置', min: 'superadmin' },
  { key: 'categories', label: '版块', min: 'superadmin' },
  { key: 'announcements', label: '公告', min: 'superadmin' },
  { key: 'servers', label: '服务器白名单', min: 'superadmin' },
  { key: 'permissions', label: '权限下放', min: 'superadmin' },
] as const satisfies readonly TabSpec[];

type TabKey = (typeof TABS)[number]['key'];

function isAllowed(
  role: UserRole,
  permissions: readonly AdminPermission[],
  item: TabSpec,
): boolean {
  if (!roleAtLeast(role, item.min)) {
    return false;
  }
  if (item.capability !== undefined && !hasAdminPermission(role, permissions, item.capability)) {
    return false;
  }
  if (
    item.anyOf !== undefined &&
    !item.anyOf.some((capability) => hasAdminPermission(role, permissions, capability))
  ) {
    return false;
  }
  return true;
}

function isTabKey(value: string | null): value is TabKey {
  return value !== null && TABS.some((item) => item.key === value);
}

export default function AdminDashboard({
  role,
  userName,
  viewerId,
  permissions,
}: {
  role: UserRole;
  userName: string;
  viewerId: string;
  permissions: readonly AdminPermission[];
}) {
  const searchParams = useSearchParams();
  const requested = searchParams.get('tab');
  const visibleTabs = TABS.filter((item) => isAllowed(role, permissions, item));
  const initialTab: TabKey =
    isTabKey(requested) && visibleTabs.some((item) => item.key === requested)
      ? requested
      : (visibleTabs[0]?.key ?? 'overview');
  const [tab, setTab] = useState<TabKey>(initialTab);

  function selectTab(next: TabKey): void {
    // Switching panels must not re-run the force-dynamic admin page. Keep the
    // URL shareable by rewriting the query directly instead of navigating.
    setTab(next);
    window.history.replaceState(null, '', `/admin?tab=${next}`);
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowRight') {
      next = (index + 1) % visibleTabs.length;
    } else if (event.key === 'ArrowLeft') {
      next = (index - 1 + visibleTabs.length) % visibleTabs.length;
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = visibleTabs.length - 1;
    }
    const target = visibleTabs[next];
    if (target === undefined) {
      return;
    }
    selectTab(target.key);
    window.requestAnimationFrame(() => {
      document.getElementById(`admin-tab-${target.key}`)?.focus();
    });
  }

  return (
    <>
      <section className="card">
        <div className="section-heading">
          <h1>管理后台</h1>
          <span className="muted small">
            {userName} · {roleLabel(role)}
          </span>
        </div>
        <div className="tabs" role="tablist" aria-label="管理后台分区">
          {visibleTabs.map((item, index) => (
            <button
              key={item.key}
              id={`admin-tab-${item.key}`}
              className={`tab${tab === item.key ? ' active' : ''}`}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              aria-controls={`admin-panel-${item.key}`}
              tabIndex={tab === item.key ? 0 : -1}
              onClick={() => selectTab(item.key)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </section>

      <div
        className="tab-panel"
        role="tabpanel"
        id={`admin-panel-${tab}`}
        aria-labelledby={`admin-tab-${tab}`}
        tabIndex={-1}
      >
        {tab === 'overview' ? <AdminOverview /> : null}
        {tab === 'reports' ? <AdminReports /> : null}
        {tab === 'users' ? <AdminUsers role={role} viewerId={viewerId} /> : null}
        {tab === 'textures' ? <AdminTextures /> : null}
        {tab === 'growth' ? <AdminGrowth role={role} permissions={permissions} /> : null}
        {tab === 'rules' ? <AdminRules /> : null}
        {tab === 'home' ? <AdminHome /> : null}
        {tab === 'captcha' ? <AdminCaptcha /> : null}
        {tab === 'site' ? <AdminSite /> : null}
        {tab === 'categories' ? <AdminCategories /> : null}
        {tab === 'announcements' ? <AdminAnnouncements /> : null}
        {tab === 'servers' ? <AdminServers /> : null}
        {tab === 'permissions' ? <AdminPermissionsPanel /> : null}
      </div>
    </>
  );
}
