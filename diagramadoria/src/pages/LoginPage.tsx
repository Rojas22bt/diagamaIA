import { useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { useSelector } from 'react-redux';
import { ArrowRight, Check, Eye, EyeOff, LockKeyhole, Mail, Network, User } from 'lucide-react';
import { useAppDispatch } from '../store/store';
import { clearError, login, register } from '../store/authSlice';
import type { RootState } from '../store/store';
import '../styles/LoginCss.css'

const LoginPage = () => {
    const navigate = useNavigate();
    const dispatch = useAppDispatch();
    const [isRegister, setIsRegister] = useState<boolean>(false);
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirm, setShowConfirm] = useState(false);
    const [passwordError, setPasswordError] = useState('');
    const { loading, error } = useSelector((state: RootState) => state.auth);
    const token = useSelector((state: RootState) => state.auth.token);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            const formData = new FormData(e.target as HTMLFormElement);
            const nombre = formData.get('name') as string;
            const correo  = formData.get('username') as string;
            const confirm = formData.get('confirm') as string;
            const contrasena = formData.get('password') as string;
            if (isRegister) {
                if (contrasena !== confirm) {
                    setPasswordError('Las contraseñas no coinciden');
                    return;
                }
                setPasswordError('');
                await dispatch(register({ correo, contrasena, nombre}));
            } else {
                console.log("Intentando iniciar sesión con:", { correo, contrasena });
                await dispatch(login({ correo, contrasena }));
            }    
        } catch (error) {
            console.error("Error en el proceso de autenticación:", error);
        }
    };

    useEffect(() => {
        if (token) {
            navigate('/dashboard');  // Ir al ProjectDashboard (proyectos colaborativos)
        }
    }, [token, navigate]);

    const changeMode = (registerMode: boolean) => {
        setIsRegister(registerMode);
        setPasswordError('');
        setShowPassword(false);
        setShowConfirm(false);
        dispatch(clearError());
    };

    return (
        <main className="auth-page">
            <section className="auth-showcase" aria-label="Presentación de DiagramaIA">
                <div className="auth-showcase-brand">
                    <span className="auth-brand-icon"><Network size={22} /></span>
                    <span>DiagramaIA</span>
                </div>
                <div className="auth-showcase-copy">
                    <span className="auth-eyebrow">DISEÑO UML INTELIGENTE</span>
                    <h1>Convierte tus ideas en diagramas claros.</h1>
                    <p>Crea clases, relaciones y validaciones colaborativas desde un solo entorno.</p>
                    <ul>
                        <li><span><Check size={14} /></span> Editor UML colaborativo</li>
                        <li><span><Check size={14} /></span> Validación automática de modelos</li>
                        <li><span><Check size={14} /></span> Generación de Backend y Flutter</li>
                    </ul>
                </div>
                <div className="auth-showcase-grid" aria-hidden="true" />
            </section>

            <section className="auth-panel">
                <div className="auth-card" role="dialog" aria-labelledby="auth-title">
                    <div className="auth-card-header">
                        <span className="auth-mobile-brand"><Network size={18} /> DiagramaIA</span>
                        <h2 id="auth-title">{isRegister ? 'Crea tu cuenta' : 'Bienvenido de nuevo'}</h2>
                        <p>{isRegister ? 'Empieza a diseñar tus modelos UML.' : 'Ingresa para continuar al editor.'}</p>
                    </div>

                    <div className="auth-tabs" role="tablist" aria-label="Modo de autenticación">
                        <button type="button" role="tab" aria-selected={!isRegister} className={!isRegister ? 'active' : ''} onClick={() => changeMode(false)}>Iniciar sesión</button>
                        <button type="button" role="tab" aria-selected={isRegister} className={isRegister ? 'active' : ''} onClick={() => changeMode(true)}>Registrarse</button>
                    </div>

                    <form onSubmit={handleSubmit}>
                        {isRegister && (
                            <div className="auth-field">
                                <label htmlFor="name">Nombre completo</label>
                                <div className="auth-input-wrap">
                                    <User size={17} />
                                    <input id="name" name="name" type="text" placeholder="Ej. Ana Rodríguez" required />
                                </div>
                            </div>
                        )}

                        <div className="auth-field">
                            <label htmlFor="username">Correo electrónico</label>
                            <div className="auth-input-wrap">
                                <Mail size={17} />
                                <input type="email" id="username" name="username" placeholder="nombre@ejemplo.com" required />
                            </div>
                        </div>

                        <div className="auth-field">
                            <label htmlFor="password">Contraseña</label>
                            <div className="auth-input-wrap">
                                <LockKeyhole size={17} />
                                <input type={showPassword ? 'text' : 'password'} id="password" name="password" placeholder="Ingresa tu contraseña" required />
                                <button type="button" className="auth-password-toggle" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} onClick={() => setShowPassword(value => !value)}>
                                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                </button>
                            </div>
                        </div>

                        {isRegister && (
                            <div className="auth-field">
                                <label htmlFor="confirm">Confirmar contraseña</label>
                                <div className="auth-input-wrap">
                                    <LockKeyhole size={17} />
                                    <input type={showConfirm ? 'text' : 'password'} id="confirm" name="confirm" placeholder="Repite tu contraseña" required />
                                    <button type="button" className="auth-password-toggle" aria-label={showConfirm ? 'Ocultar confirmación' : 'Mostrar confirmación'} onClick={() => setShowConfirm(value => !value)}>
                                        {showConfirm ? <EyeOff size={17} /> : <Eye size={17} />}
                                    </button>
                                </div>
                            </div>
                        )}

                        {(error || passwordError) && <div className="auth-error" role="alert">{passwordError || error}</div>}

                        <button type="submit" className="auth-submit" disabled={loading}>
                            {loading ? 'Procesando…' : (isRegister ? 'Crear cuenta' : 'Iniciar sesión')}
                            {!loading && <ArrowRight size={17} />}
                        </button>
                    </form>

                    <p className="auth-footer">
                        {isRegister ? 'Al registrarte aceptas usar DiagramaIA de forma responsable.' : '¿No tienes cuenta? '}
                        {!isRegister && <button type="button" onClick={() => changeMode(true)}>Crear cuenta</button>}
                    </p>
                </div>
            </section>
        </main>
    );
};

export default LoginPage;
