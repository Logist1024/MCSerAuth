'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, startTransition } from 'react';
import { roleAtLeast, type UserHeaderResponse } from '@mcserauth/shared';
import { fetchUserHeader } from '@/lib/api-client';
import { signOut } from '@/lib/auth-client';
import Avatar from './avatar';
import AppearanceMenu from './appearance/appearance-menu';
import { Icon, LogoMark } from './icons';
import { useToast } from './toast';

/** Sticky community header: navigation, composer entry, unread badge and account menu. */
export default function SiteHeader({
  siteName = 'MCSerAuth 社区',
  tagline = '社区',
  iconUrl = null,
  initialHeader,
}: {
  siteName?: string;
  tagline?: string;
  iconUrl?: string | null;
  /** Server-fetched header aggregate from the layout; skips the mount fetch. */
  initialHeader?: UserHeaderResponse | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();
  const [session, setSession] = useState<UserHeaderResponse['user'] | null | undefined>(
    initialHeader === undefined ? undefined : (initialHeader?.user ?? null),
  );
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialHeader?.user.avatarUrl ?? null);
  const [unread, setUnread] = useState<number>(initialHeader?.unreadCount ?? 0);
  const [signingOut, setSigningOut] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const mobileNav = useRef<HTMLDetailsElement>(null);
  const inFlight = useRef(false);
  const lastFocusReload = useRef(0);

  const reload = useCallback(async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    try {
      // One aggregate request replaces the old session → settings → unread
      // chain, removing a full round-trip from every page load.
      const header = await fetchUserHeader();
      setSession(header.user);
      setAvatarUrl(header.user.avatarUrl);
      setUnread(header.unreadCount);
    } catch {
      setSession(null);
      setAvatarUrl(null);
      setUnread(0);
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    const onSessionChanged = (): void => {
      // Let the browser apply the cleared session cookie before refetching.
      window.setTimeout(() => {
        void reload();
      }, 120);
    };
    const onNotificationsChanged = (): void => {
      void reload();
    };
    const onFocus = (): void => {
      const now = Date.now();
      if (now - lastFocusReload.current < 30_000) {
        return;
      }
      lastFocusReload.current = now;
      void reload();
    };
    window.addEventListener('mcserauth:session-changed', onSessionChanged);
    window.addEventListener('mcserauth:notifications-changed', onNotificationsChanged);
    window.addEventListener('focus', onFocus);
    // The layout already resolved the header server-side; the client fetch is
    // reserved for the refresh events above (and for callers without a
    // server-provided initial header).
    if (initialHeader === undefined) {
      void reload();
    }
    return () => {
      window.removeEventListener('mcserauth:session-changed', onSessionChanged);
      window.removeEventListener('mcserauth:notifications-changed', onNotificationsChanged);
      window.removeEventListener('focus', onFocus);
    };
  }, [reload, initialHeader]);

  useEffect(() => {
    if (menu.current !== null) {
      menu.current.open = false;
    }
    if (mobileNav.current !== null) {
      mobileNav.current.open = false;
    }
  }, [pathname]);

  useEffect(() => {
    const onDocumentClick = (event: MouseEvent): void => {
      if (!(event.target instanceof Node)) {
        return;
      }
      for (const element of [menu.current, mobileNav.current]) {
        if (element !== null && element.open && !element.contains(event.target)) {
          element.open = false;
        }
      }
    };
    document.addEventListener('click', onDocumentClick);
    return () => document.removeEventListener('click', onDocumentClick);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      for (const element of [menu.current, mobileNav.current]) {
        if (element !== null && element.open) {
          element.open = false;
          element.querySelector<HTMLElement>('summary')?.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  async function handleSignOut(): Promise<void> {
    setSigningOut(true);
    try {
      await signOut();
      setSession(null);
      setAvatarUrl(null);
      setUnread(0);
      window.dispatchEvent(new Event('mcserauth:session-changed'));
      toast.success('已退出登录');
      startTransition(() => {
        router.push('/forum');
        router.refresh();
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '退出登录失败');
    } finally {
      setSigningOut(false);
    }
  }

  const isModerator = roleAtLeast(session?.role, 'reviewer');
  const signedIn = session !== null && session !== undefined;
  const onLoginPage = pathname.startsWith('/login');
  const forumActive = pathname === '/forum' || pathname.startsWith('/forum/');
  const texturesActive = pathname === '/textures' || pathname.startsWith('/textures/');
  const loginNext = pathname.startsWith('/login') ? '/forum' : pathname;
  const loginHref = `/login?next=${encodeURIComponent(loginNext)}`;
  const composeHref =
    session === null ? `/login?next=${encodeURIComponent('/forum/new')}` : '/forum/new';

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link className="brand" href="/" aria-label={`${siteName} 首页`}>
          {iconUrl === null ? (
            <LogoMark size={30} />
          ) : (
            <img
              className="brand-logo"
              src={iconUrl}
              alt=""
              width={30}
              height={30}
              decoding="async"
            />
          )}
          <span className="brand-text">
            <span className="brand-name">{siteName}</span>
            <span className="brand-sub">{tagline}</span>
          </span>
        </Link>

        <nav className="primary-nav" aria-label="主导航">
          <Link
            className="primary-nav-link"
            href="/forum"
            aria-current={forumActive ? 'page' : undefined}
          >
            论坛
          </Link>
          <Link
            className="primary-nav-link"
            href="/textures"
            aria-current={texturesActive ? 'page' : undefined}
          >
            游戏账号管理
          </Link>
        </nav>

        <div className="header-actions">
          <details className="mobile-nav" ref={mobileNav}>
            <summary className="mobile-nav-trigger" aria-label="打开导航菜单">
              <span className="mobile-nav-bars" aria-hidden="true" />
            </summary>
            <nav
              className="mobile-nav-panel"
              aria-label="移动端导航"
              onClick={(event) => {
                if (
                  event.target instanceof Element &&
                  event.target.closest('a') !== null &&
                  mobileNav.current !== null
                ) {
                  mobileNav.current.open = false;
                }
              }}
            >
              <Link
                className="mobile-nav-item"
                href="/forum"
                aria-current={forumActive ? 'page' : undefined}
              >
                论坛
              </Link>
              <Link
                className="mobile-nav-item"
                href="/textures"
                aria-current={texturesActive ? 'page' : undefined}
              >
                游戏账号管理
              </Link>
              {signedIn ? (
                <Link className="mobile-nav-item" href="/forum/growth">
                  成长中心
                </Link>
              ) : null}
              {signedIn ? (
                <Link className="mobile-nav-item" href={composeHref}>
                  发起新话题
                </Link>
              ) : null}
              {signedIn && isModerator ? (
                <Link className="mobile-nav-item" href="/admin">
                  管理后台
                </Link>
              ) : null}
              {!signedIn && !onLoginPage ? (
                <Link className="mobile-nav-item" href={loginHref}>
                  登录 / 注册
                </Link>
              ) : null}
            </nav>
          </details>
          <AppearanceMenu />
          {signedIn ? (
            <Link
              className="button primary small header-compose"
              href={composeHref}
              aria-label="发起新话题"
            >
              <Icon name="pen" width={16} height={16} />
              <span>发帖</span>
            </Link>
          ) : null}

          {session === undefined ? (
            <span className="header-loading" aria-hidden="true" />
          ) : session !== null ? (
            <>
              {isModerator ? (
                <Link className="icon-button" href="/admin" aria-label="管理后台" title="管理后台">
                  <Icon name="shield" width={19} height={19} />
                </Link>
              ) : null}

              <Link
                className="icon-button badge-button"
                href="/notifications"
                aria-label={unread > 0 ? `通知，${unread} 条未读` : '通知'}
                title="通知"
              >
                <Icon name="bell" width={19} height={19} />
                {unread > 0 ? (
                  <span className="nav-badge">{unread > 99 ? '99+' : unread}</span>
                ) : null}
              </Link>

              <details className="user-menu" ref={menu}>
                <summary className="user-menu-trigger" aria-label={`账号菜单：${session.name}`}>
                  <Avatar name={session.name} src={avatarUrl} size="sm" />
                  <span className="user-menu-name">{session.name}</span>
                  <Icon name="chevronDown" width={14} height={14} className="user-menu-chevron" />
                </summary>
                <div
                  className="user-menu-popover"
                  onClick={(event) => {
                    if (
                      event.target instanceof Element &&
                      event.target.closest('a') !== null &&
                      menu.current !== null
                    ) {
                      menu.current.open = false;
                    }
                  }}
                >
                  <div className="user-menu-identity">
                    <strong>{session.name}</strong>
                    <span>{session.email}</span>
                  </div>
                  <Link className="user-menu-item" href={`/users/${session.id}`}>
                    <Icon name="user" width={16} height={16} />
                    个人主页
                  </Link>
                  <Link className="user-menu-item" href={`/users/${session.id}#security`}>
                    <Icon name="settings" width={16} height={16} />
                    账号与安全
                  </Link>
                  <Link className="user-menu-item" href="/forum/growth">
                    <Icon name="star" width={16} height={16} />
                    成长中心
                  </Link>
                  <Link className="user-menu-item" href="/textures">
                    <Icon name="gamepad" width={16} height={16} />
                    游戏账号管理
                  </Link>
                  <button
                    className="user-menu-item user-menu-signout"
                    type="button"
                    onClick={() => void handleSignOut()}
                    disabled={signingOut}
                  >
                    <Icon name="logout" width={16} height={16} />
                    {signingOut ? '退出中…' : '退出登录'}
                  </button>
                </div>
              </details>
            </>
          ) : onLoginPage ? null : (
            <div className="auth-actions">
              <Link className="button ghost small" href={loginHref}>
                登录
              </Link>
              <Link className="button primary small" href={`${loginHref}&mode=signup`}>
                注册
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
