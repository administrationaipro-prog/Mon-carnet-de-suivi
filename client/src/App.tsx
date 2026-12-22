import { TransferReceive } from './pages/Transfer';
import type React from 'react';
import { BackToExit } from './components/BackToExit';
import { FinancePage } from './pages/Finance';
import { GoalsPage, LotMarginPage } from './pages/Money';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AppProvider, useApp } from './state';
import { Layout } from './components/Layout';
import { Loading, Notice } from './components/ui';
import { Login, Register, VerifyEmail, ForgotPassword, ResetPassword, VerifyPending, Mfa } from './pages/Auth';
import { Home } from './pages/Home';
import { Guide } from './pages/Guide';
import { AnimalForm } from './pages/Herd';
import { Herd } from './pages/HerdList';
import { NewAnimal } from './pages/HerdAdd';
import { HerdExit } from './pages/HerdExit';
import { AnimalDetail } from './pages/AnimalDetail';
import { Weigh } from './pages/Weigh';
import { Repro, Parcels } from './pages/Journals';
import { Feeding } from './pages/Feeding';
import { BreedRefsPage, ProtocolFormPage, ProtocolPage } from './pages/Nutrition';
import { ReviewPage, CriteriaPage } from './pages/Ewes';
import { Health } from './pages/Health';
import { Deworm } from './pages/Deworm';
import { Observe } from './pages/Observe';
import { Analytics } from './pages/Analytics';
import { ReproHome, LutteWizard, LambingPage, EchoPage } from './pages/Repro';
import { Stock } from './pages/Stock';
import { Register as FlockRegister } from './pages/Register';
import { Shop } from './pages/Shop';
import { Members, Collective } from './pages/Farm';
import { Account, Notifications } from './pages/Account';
import { ReviewList, ReviewDetail } from './pages/Review';
import { Admin, AdminFarmView } from './pages/Admin';
import { InstallPage } from './components/Install';
import { AuthShell } from './pages/Auth';
import { Icon } from './components/Icon';
import { VetSpace, FarmVetAccess, VerifyPage } from './pages/Vet';
import { BreedingHome, ListingPage, BreedingSimulation, ProposalPage } from './pages/Breeding';
import { ParasiteHome, ExamTour, ParasiteSettingsPage, CoproPage } from './pages/Parasite';
import { ReproProtocolPage } from './components/ReproProtocol';
import { ContestPage, AdminContests, AdminContest, AdminEntrySheet } from './pages/Contest';

function AdminFarm() { const { id } = useParams(); return <AdminFarmView id={id!} />; }

function Routed() {
  const { me, farm, t } = useApp();
  if (!me) return <div className="center pad"><Loading /></div>;
  const publicRoutes = (
    <>
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/verifier/:number" element={me.user && me.user.email_verified ? <VerifyPage /> : <AuthShell title={t('verify_doc_title')}><VerifyPage /></AuthShell>} />
      <Route path="/installer" element={me.user && me.user.email_verified ? <InstallPage /> : <AuthShell title={`📲 ${t('install_title')}`}><InstallPage embedded /></AuthShell>} />
    </>
  );
  if (!me.user) {
    return (
      <Routes>
        {publicRoutes}
        <Route path="/register" element={<Register />} />
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }
  if (!me.user.email_verified) return <Routes>{publicRoutes}<Route path="*" element={<VerifyPending />} /></Routes>;
  if (me.user.platform_role === 'admin' && !me.mfa_verified) return <Mfa />;
  const role = me.user.platform_role;
  const needFarm = (el: React.ReactElement) => (farm ? el : <Navigate to="/" replace />);
  return (
    <Layout>
      <BackToExit />
      <Routes>
        {publicRoutes}
        <Route path="/" element={<Home />} />
        <Route path="/herd" element={needFarm(<Herd />)} />
        <Route path="/herd/new" element={needFarm(<NewAnimal />)} />
        <Route path="/herd/sortie" element={needFarm(<HerdExit />)} />
        <Route path="/herd/:id" element={needFarm(<AnimalDetail />)} />
        <Route path="/herd/:id/edit" element={needFarm(<AnimalForm />)} />
        <Route path="/weigh" element={needFarm(<Weigh />)} />
        <Route path="/analytics" element={needFarm(<Analytics />)} />
        <Route path="/feeding" element={needFarm(<Feeding />)} />
        <Route path="/feeding/races" element={needFarm(<BreedRefsPage />)} />
        <Route path="/feeding/protocoles/nouveau" element={needFarm(<ProtocolFormPage />)} />
        <Route path="/feeding/protocoles/:id" element={needFarm(<ProtocolPage />)} />
        <Route path="/stock" element={needFarm(<Stock />)} />
        <Route path="/comptes" element={needFarm(<FinancePage />)} />
        <Route path="/comptes/lot/:lotId" element={needFarm(<LotMarginPage />)} />
        <Route path="/analytics/objectifs" element={needFarm(<GoalsPage />)} />
        <Route path="/transfert" element={needFarm(<TransferReceive />)} />
        <Route path="/transfert/:code" element={needFarm(<TransferReceive />)} />
        <Route path="/registre" element={needFarm(<FlockRegister />)} />
        <Route path="/boutique" element={needFarm(<Shop />)} />
        <Route path="/health" element={needFarm(<Health />)} />
        <Route path="/health/vermifuge" element={needFarm(<Deworm />)} />
        <Route path="/health/observer" element={needFarm(<Observe />)} />
        <Route path="/repro" element={needFarm(<ReproHome />)} />
        <Route path="/repro/journal" element={needFarm(<Repro />)} />
        <Route path="/repro/lutte" element={needFarm(<LutteWizard />)} />
        <Route path="/repro/mise-bas" element={needFarm(<LambingPage />)} />
        <Route path="/repro/echographie" element={needFarm(<EchoPage />)} />
        <Route path="/repro/protocole" element={needFarm(<ReproProtocolPage />)} />
        <Route path="/repro/brebis" element={needFarm(<ReviewPage />)} />
        <Route path="/repro/criteres" element={needFarm(<CriteriaPage />)} />
        <Route path="/simulateur" element={<SimulatorRedirect />} />
        <Route path="/parcels" element={needFarm(<Parcels />)} />
        <Route path="/members" element={needFarm(<Members />)} />
        <Route path="/collective" element={farm || role === 'analyst' || role === 'admin' ? <Collective /> : <Navigate to="/" replace />} />
        <Route path="/saillies" element={needFarm(<BreedingHome />)} />
        <Route path="/saillies/annonce/:id" element={needFarm(<ListingPage />)} />
        <Route path="/saillies/simulation" element={needFarm(<BreedingSimulation />)} />
        <Route path="/saillies/proposition/:id" element={needFarm(<ProposalPage />)} />
        <Route path="/parasitisme" element={needFarm(<ParasiteHome />)} />
        <Route path="/parasitisme/tournee" element={needFarm(<ExamTour />)} />
        <Route path="/parasitisme/seuils/:species" element={needFarm(<ParasiteSettingsPage />)} />
        <Route path="/parasitisme/copro/:id" element={needFarm(<CoproPage />)} />
        <Route path="/veterinaire" element={needFarm(<FarmVetAccess />)} />
        <Route path="/veto" element={<VetSpace />} />
        <Route path="/concours" element={<ContestPage />} />
        <Route path="/guide" element={<Guide />} />
        <Route path="/account" element={<Account />} />
        <Route path="/notifications" element={<Notifications />} />
        {(role === 'admin' || role === 'validator') && <Route path="/review" element={<ReviewList />} />}
        {(role === 'admin' || role === 'validator') && <Route path="/review/:id" element={<ReviewDetail />} />}
        {role === 'admin' && <Route path="/admin" element={<Admin />} />}
        {role === 'admin' && <Route path="/admin/farm/:id" element={<AdminFarm />} />}
        {role === 'admin' && <Route path="/admin/concours" element={<AdminContests />} />}
        {role === 'admin' && <Route path="/admin/concours/:id" element={<AdminContest />} />}
        {role === 'admin' && <Route path="/admin/concours/:id/:eid" element={<AdminEntrySheet />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter><Routed /></BrowserRouter>
    </AppProvider>
  );
}

/** L'ancien simulateur est devenu l'onglet « Tester un couple » de la page Reproduction. */
function SimulatorRedirect() {
  const { search } = useLocation();
  const p = new URLSearchParams(search); p.set('tab', 'test');
  return <Navigate to={`/repro?${p.toString()}`} replace />;
}
