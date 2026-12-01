import { useState } from 'react';
import { LayoutDashboard, ShieldCheck, Settings, Server } from 'lucide-react';
import { DomainsView } from './components/views/DomainsView';
import { DevicesView } from './components/views/DevicesView';

export default function App() {
  const [view, setView] = useState<'dashboard' | 'devices' | 'domains'>('dashboard');
  const [loading] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex">
      <nav className="w-64 border-r border-slate-200 dark:border-slate-800 p-4 space-y-2">
        <h1 className="font-bold text-xl px-2 mb-8">NextDNS Vizual</h1>
        <button onClick={() => setView('dashboard')} className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
          <LayoutDashboard size={20} /> Dashboard
        </button>
        <button onClick={() => setView('devices')} className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
          <Server size={20} /> Dispozitive
        </button>
        <button onClick={() => setView('domains')} className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
          <ShieldCheck size={20} /> Domenii
        </button>
      </nav>
      
      <main className="flex-1 p-8">
        {view === 'domains' && (
          <DomainsView 
            analytics={null} 
            loading={loading} 
            onQuickBlockDomain={async () => {}} 
            onQuickAllowDomain={async () => {}} 
          />
        )}
        {view === 'devices' && (
          <DevicesView 
            analytics={null} 
            loading={loading} 
            selectedDeviceId="all" 
            onSelectDevice={() => {}} 
          />
        )}
        {view === 'dashboard' && (
          <div className="text-center py-20 text-slate-500">
            <Settings className="mx-auto mb-4" size={48} />
            <p>Selecție Dashboard activă.</p>
          </div>
        )}
      </main>
    </div>
  );
}