import {resolveSiteUrl, seoMeta} from '~/lib/seo';
import {loadEmptyCollections} from '~/lib/live';
import {Analytics, getShopAnalytics, useNonce} from '@shopify/hydrogen';
import {hasTrackingConsent} from '~/lib/ui';
import {
  Outlet,
  useRouteError,
  isRouteErrorResponse,
  type ShouldRevalidateFunction,
  Links,
  Meta,
  Scripts,
  ScrollRestoration,
  useRouteLoaderData,
} from 'react-router';
import type {Route} from './+types/root';
import {
  FOOTER_QUERY,
  HEADER_QUERY,
  MENU_COLLECTIONS_QUERY,
} from '~/lib/fragments';
import {CookieConsent} from './components/CookieConsent';
import {ToastProvider} from './lib/ui';
import {BRAND} from './lib/config';
import {SITE} from './lib/content';
import compiledAppStyles from '~/styles/app.css?inline';
import archivoFont from '~/assets/fonts/archivo-latin-wdth-normal.woff2?url';
import interFont from '~/assets/fonts/inter-latin-wght-normal.woff2?url';
import {PageLayout} from './components/PageLayout';
import {BrandLogo} from './components/BrandLogo';
import {Tracking} from './components/Tracking';
import {TRACKING} from '~/lib/config';
import {COLLECTION_IMAGES} from '~/lib/content';

// Reuse the server-rendered CSS during hydration instead of downloading it
// again inside the client bundle. The development import still supports HMR.
const appStyles =
  import.meta.env.SSR || import.meta.env.DEV
    ? compiledAppStyles
    : (document.getElementById('hk-app-styles')?.textContent ?? '');

export type RootLoader = typeof loader;

/**
 * This is important to avoid re-fetching root queries on sub-navigations
 */
export const shouldRevalidate: ShouldRevalidateFunction = ({
  formMethod,
  currentUrl,
  nextUrl,
}) => {
  // revalidate when a mutation is performed e.g add to cart, login...
  if (formMethod && formMethod !== 'GET') return true;

  // revalidate when manually revalidating via useRevalidator
  if (currentUrl.toString() === nextUrl.toString()) return true;

  // Defaulting to no revalidation for root loader data to improve performance.
  // When using this feature, you risk your UI getting out of sync with your server.
  // Use with caution. If you are uncomfortable with this optimization, update the
  // line below to `return defaultShouldRevalidate` instead.
  // For more details see: https://remix.run/docs/en/main/route/should-revalidate
  return false;
};

/** Shared external resources; page styles are rendered directly by Layout. */
export function links() {
  return [
    {
      rel: 'preconnect',
      href: 'https://cdn.shopify.com',
    },
    {
      rel: 'preconnect',
      href: 'https://shop.app',
    },
    {rel: 'icon', href: '/favicon.ico', sizes: 'any'},
    {rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32.png'},
    {rel: 'apple-touch-icon', href: '/apple-touch-icon.png'},
    {rel: 'manifest', href: '/site.webmanifest'},
  ];
}

export const meta: Route.MetaFunction = ({matches, location}) =>
  seoMeta({
    matches,
    location,
    title: 'Sneakers au Maroc · Livraison gratuite',
    description: BRAND.tagline,
  });

export async function loader(args: Route.LoaderArgs) {
  // Start fetching non-critical data without blocking time to first byte
  const deferredData = loadDeferredData(args);

  // Await the critical data required to render initial state of the page
  const criticalData = await loadCriticalData(args);

  const {storefront, env} = args.context;

  return {
    ...deferredData,
    ...criticalData,
    publicStoreDomain: env.PUBLIC_STORE_DOMAIN,
    origin: new URL(args.request.url).origin,
    siteUrl: resolveSiteUrl(args.request, env),
    tracking: {
      ga4: env.PUBLIC_GA4_ID || TRACKING.ga4,
      metaPixel: env.PUBLIC_META_PIXEL_ID || TRACKING.metaPixel,
      tiktokPixel: env.PUBLIC_TIKTOK_PIXEL_ID || TRACKING.tiktokPixel,
      clarity: env.PUBLIC_CLARITY_ID || TRACKING.clarity,
    },
    verification: {
      google:
        env.PUBLIC_GOOGLE_SITE_VERIFICATION || TRACKING.googleSiteVerification,
      meta:
        env.PUBLIC_META_DOMAIN_VERIFICATION || TRACKING.metaDomainVerification,
    },
    shop: getShopAnalytics({
      storefront,
      publicStorefrontId: env.PUBLIC_STOREFRONT_ID,
    }),
    consent: {
      checkoutDomain: env.PUBLIC_CHECKOUT_DOMAIN || env.PUBLIC_STORE_DOMAIN,
      storefrontAccessToken: env.PUBLIC_STOREFRONT_API_TOKEN,
      withPrivacyBanner: false,
      // localize the privacy banner
      country: args.context.storefront.i18n.country,
      language: args.context.storefront.i18n.language,
    },
  };
}

/**
 * Load data necessary for rendering content above the fold. This is the critical data
 * needed to render the page. If it's unavailable, the whole page should 400 or 500 error.
 */
async function loadCriticalData({context}: Route.LoaderArgs) {
  const {storefront} = context;

  const [header, emptyCollections] = await Promise.all([
    storefront
      .query(HEADER_QUERY, {
        cache: storefront.CacheLong(),
        variables: {
          headerMenuHandle: 'main-menu', // Adjust to your header menu handle
        },
      })
      .catch((error: Error) => {
        console.error('Header Storefront API query failed', error);
        // Header/Footer navigation is driven by local config, so keep the
        // storefront available even if Shopify has a transient fetch failure.
        return {} as Awaited<ReturnType<typeof storefront.query>>;
      }),
    loadEmptyCollections(storefront),
  ]);

  return {header, emptyCollections};
}

/**
 * Load data for rendering content below the fold. This data is deferred and will be
 * fetched after the initial page load. If it's unavailable, the page should still 200.
 * Make sure to not throw any errors here, as it will cause the page to 500.
 */
function loadDeferredData({context}: Route.LoaderArgs) {
  const {storefront, customerAccount, cart} = context;

  // defer the footer query (below the fold)
  const footer = storefront
    .query(FOOTER_QUERY, {
      cache: storefront.CacheLong(),
      variables: {
        footerMenuHandle: 'footer', // Adjust to your footer menu handle
      },
    })
    .catch((error: Error) => {
      // Log query errors, but don't throw them so the page can still render
      console.error(error);
      return null;
    });
  const menuImages = storefront
    .query(MENU_COLLECTIONS_QUERY, {cache: storefront.CacheLong()})
    .then((r) => {
      const map: Record<
        string,
        {
          url: string;
          altText?: string | null;
          width?: number | null;
          height?: number | null;
        }
      > = {...COLLECTION_IMAGES};
      for (const c of r.collections.nodes) {
        // Shopify collection image > our photography > first product photo
        const img =
          c.image ??
          COLLECTION_IMAGES[c.handle] ??
          c.products.nodes[0]?.featuredImage;
        if (img) map[c.handle] = img;
      }
      return map;
    })
    .catch((error: Error) => {
      console.error(error);
      return {...COLLECTION_IMAGES} as Record<string, {url: string}>;
    });
  return {
    cart: cart.get().catch((error: Error) => {
      console.error('Cart fetch failed', error);
      return null;
    }),
    isLoggedIn: customerAccount.isLoggedIn().catch((error: Error) => {
      console.error('Customer account status fetch failed', error);
      return false;
    }),
    footer,
    menuImages,
  };
}

/** Domain verification tags for Google Search Console, Meta and Pinterest. */
function VerificationTags() {
  const data = useRouteLoaderData<RootLoader>('root');
  const v = data?.verification;
  return (
    <>
      <meta name="p:domain_verify" content="4079b8ecae45841de9dbc99b4f8f8e94" />
      {v?.google ? (
        <meta name="google-site-verification" content={v.google} />
      ) : null}
      {v?.meta ? (
        <meta name="facebook-domain-verification" content={v.meta} />
      ) : null}
    </>
  );
}

export function Layout({children}: {children?: React.ReactNode}) {
  const nonce = useNonce();

  return (
    <html lang="fr-MA" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <meta name="theme-color" content="#12100e" />
        <Meta />
        {/* Discover the route's high-priority hero image before font preloads. */}
        <Links />
        <link
          rel="preload"
          href={archivoFont}
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href={interFont}
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        {/* Vite resolves imports and font URLs before inlining the shared CSS.
            First visits can paint without another render-blocking CDN request. */}
        <style
          id="hk-app-styles"
          nonce={nonce}
          dangerouslySetInnerHTML={{__html: appStyles}}
        />
        <VerificationTags />
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: "document.documentElement.classList.add('js')",
          }}
        />
      </head>
      <body>
        {children}
        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export default function App() {
  const data = useRouteLoaderData<RootLoader>('root');

  if (!data) {
    return <Outlet />;
  }

  return (
    <Analytics.Provider
      cart={data.cart}
      shop={data.shop}
      consent={data.consent}
      // Our cookie banner is the single source of truth for tracking.
      canTrack={hasTrackingConsent}
    >
      <ToastProvider>
        <PageLayout {...data}>
          <Outlet />
        </PageLayout>
        <CookieConsent />
        <Tracking ids={data.tracking} />
      </ToastProvider>
    </Analytics.Provider>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  let errorMessage = 'Unknown error';
  let errorStatus = 500;

  if (isRouteErrorResponse(error)) {
    errorMessage = error?.data?.message ?? error.data;
    errorStatus = error.status;
  } else if (error instanceof Error) {
    errorMessage = error.message;
  }

  return (
    <div className="route-error">
      <BrandLogo
        variant="crown-wordmark"
        height={56}
        className="route-error-logo"
      />
      <p className="eyebrow">Erreur {errorStatus}</p>
      <h1 className="display-l">
        {errorStatus === 404 ? 'Page introuvable.' : 'Oups, un faux pas.'}
      </h1>
      <p className="muted">
        {errorStatus === 404
          ? 'Cette page n’existe pas ou a été déplacée.'
          : errorMessage}
      </p>
      <a href="/" className="btn">
        Retour à l’accueil
      </a>
    </div>
  );
}
