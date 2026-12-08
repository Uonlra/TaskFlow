"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { NavigationIcon } from "@/shared/components/layout/navigation-icon";
import { appAssistantNavigation, appMobileNavigation, isAppNavigationActive } from "@/shared/lib/constants/navigation";

export function MobileBottomNavigation({ showAssistant }: { showAssistant?: boolean }) {
  const pathname = usePathname();
  const items = showAssistant ? [...appMobileNavigation, appAssistantNavigation] : appMobileNavigation;

  return (
    <nav className="mobile-bottom-navigation" aria-label="移动导航" data-assistant={showAssistant || undefined}>
      {items.map((item) => {
        const isActive = isAppNavigationActive(pathname, item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            className={isActive ? "mobile-bottom-navigation__item is-active" : "mobile-bottom-navigation__item"}
          >
            <span className="mobile-bottom-navigation__icon" aria-hidden="true">
              <NavigationIcon name={item.icon} />
            </span>
            <span className="mobile-bottom-navigation__label">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
