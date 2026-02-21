import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, errorText } from "../api/client";

export function AdminLoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await api("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ username, password })
      });
      navigate("/admin");
    } catch (err) {
      setError(errorText((err as Error).message));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="page centered">
      <form className="card login" onSubmit={onSubmit}>
        <h1>管理员登录</h1>
        <label>
          用户名
          <input value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        <label>
          密码
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button disabled={loading}>{loading ? "登录中..." : "登录"}</button>
      </form>
    </div>
  );
}
