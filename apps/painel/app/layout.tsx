import './tokens.css';
import './painel.css';

export const metadata = {title:'RP Motors · Custos',robots:{index:false,follow:false}};
export default function Layout({children}:{children: React.ReactNode}) {
  return <html lang="pt-BR" data-theme="dark" suppressHydrationWarning><body>{children}</body></html>;
}
