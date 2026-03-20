import { homeMobileHeader } from './components/mobile-header';
import { homeSidebar } from './components/sidebar';
import { renderHomeLayout } from './layouts/app-layout';
import { homeClientScript } from './scripts/home-page.client-script';
import { homePageStyles } from './styles/home-page.styles';
import { broadcastViewMarkup } from './views/broadcast/broadcast.view';
import { dashboardViewMarkup } from './views/dashboard/dashboard.view';
import { searchViewMarkup } from './views/search/search.view';

export function renderHomePage(): string {
  return renderHomeLayout({
    styles: homePageStyles,
    mobileHeader: homeMobileHeader,
    sidebar: homeSidebar,
    views: [searchViewMarkup, dashboardViewMarkup, broadcastViewMarkup],
    clientScript: homeClientScript,
  });
}
