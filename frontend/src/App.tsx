import { Navigate, Route, Routes } from "react-router-dom";
import { ProtectedLayout } from "@/components/Layout";
import { Landing } from "@/pages/Landing";
import { Login, Register } from "@/pages/Auth";
import { Dashboard } from "@/pages/Dashboard";
import { Incidents, NewIncident } from "@/pages/Incidents";
import { IncidentPage } from "@/pages/Investigation";
import { ServiceMap } from "@/pages/ServiceMap";
import { Telemetry } from "@/pages/Telemetry";
import { Reports, ReportView } from "@/pages/Reports";
import { Evaluation } from "@/pages/Evaluation";
import { AuditLog, SettingsPage } from "@/pages/Settings";
import { ProfilePage } from "@/pages/Profile";

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/app" element={<ProtectedLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="incidents" element={<Incidents />} />
        <Route path="incidents/new" element={<NewIncident />} />
        <Route path="incidents/:id" element={<IncidentPage />} />
        <Route path="services" element={<ServiceMap />} />
        <Route path="telemetry" element={<Telemetry />} />
        <Route path="reports" element={<Reports />} />
        <Route path="reports/:id" element={<ReportView />} />
        <Route path="evaluation" element={<Evaluation />} />
        <Route path="audit" element={<AuditLog />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="profile" element={<ProfilePage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>);
}
