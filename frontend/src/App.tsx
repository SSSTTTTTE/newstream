import { Navigate, Route, Routes } from "react-router-dom";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AdminLoginPage } from "./pages/AdminLoginPage";
import { StreamerPage } from "./pages/StreamerPage";
import { ViewerPage } from "./pages/ViewerPage";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/admin/login" replace />} />
      <Route path="/admin/login" element={<AdminLoginPage />} />
      <Route path="/admin" element={<AdminDashboardPage />} />
      <Route path="/stream/:token" element={<StreamerPage />} />
      <Route path="/watch/:token" element={<ViewerPage />} />
      <Route path="*" element={<div className="page"><div className="card">页面不存在</div></div>} />
    </Routes>
  );
}
