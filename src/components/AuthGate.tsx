import { useState } from 'react';
import { ArrowRight, QrCode } from 'lucide-react';
import { signInWithGoogle } from '../firebase';

interface AuthGateProps {
  onEnterStudentSession: (sessionId: string) => void;
}

export function AuthGate({ onEnterStudentSession }: AuthGateProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionCode, setSessionCode] = useState('');

  async function handleGoogleLogin() {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'No se pudo iniciar sesión.';
      setAuthError(msg);
    } finally {
      setSigningIn(false);
    }
  }

  function handleStudentCodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = sessionCode.trim();
    if (!cleaned) return;
    // Si pegaron una URL completa, extraer el parámetro ?session=
    try {
      if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
        const url = new URL(cleaned);
        const param = url.searchParams.get('session');
        if (param) {
          onEnterStudentSession(param);
          return;
        }
      }
    } catch {
      // Continuar con el texto literal
    }
    onEnterStudentSession(cleaned);
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            EvalúaIA
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#flujo" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Flujo docente
            </a>
            <a href="#instrumentos" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Instrumentos
            </a>
            <a href="#acceso-alumno" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Acceso alumno
            </a>
          </nav>
          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={signingIn}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {signingIn ? 'Conectando...' : 'Entrar con Google'}
          </button>
        </div>
      </header>

      <main className="flex-1">
        <section className="max-w-6xl mx-auto px-6 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-slate-500 mb-3">
              Evaluación formativa en la nube · Rúbricas · Escalas · Listas de cotejo
            </p>
            <h1 className="font-display text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-[1.1] [text-wrap:balance] mb-5">
              Diseña instrumentos de evaluación con IA y aplica coevaluaciones por QR.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl mb-8">
              Genera rúbricas analíticas, escalas estimativas y listas de cotejo editables, importa tus listas de alumnos en segundos y obtén reportes triangulados de autoevaluación, coevaluación y evaluación docente.
            </p>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={signingIn}
                className="inline-flex items-center gap-2.5 px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {signingIn ? 'Abriendo acceso...' : 'Iniciar sesión docente con Google'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {authError && (
              <p className="mt-4 text-sm text-red-700" role="alert">
                {authError}
              </p>
            )}
          </div>

          <div className="lg:col-span-6 flex flex-col justify-center">
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex items-center justify-between border-b border-slate-200 pb-4 mb-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Rúbrica: Exposición de proyecto científico
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    3° Secundaria · Ciencias Naturales · Máximo 12 pts
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums font-medium text-blue-700">
                  3 criterios
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Criterio</th>
                      <th className="py-2 px-2 font-medium text-right font-mono tabular-nums">Destacado (4)</th>
                      <th className="py-2 px-2 font-medium text-right font-mono tabular-nums">Competente (3)</th>
                      <th className="py-2 pl-2 font-medium text-right font-mono tabular-nums">En proceso (2)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    <tr>
                      <td className="py-3 pr-3 font-medium text-slate-900">Planteamiento de hipótesis</td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-emerald-700 font-medium">Logrado</td>
                      <td className="py-3 px-2 text-right text-slate-500">Claro</td>
                      <td className="py-3 pl-2 text-right text-slate-400">Parcial</td>
                    </tr>
                    <tr>
                      <td className="py-3 pr-3 font-medium text-slate-900">Evidencia y análisis de datos</td>
                      <td className="py-3 px-2 text-right text-slate-500">Sólido</td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-blue-700 font-medium">Seleccionado</td>
                      <td className="py-3 pl-2 text-right text-slate-400">Básico</td>
                    </tr>
                    <tr>
                      <td className="py-3 pr-3 font-medium text-slate-900">Argumentación oral</td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-emerald-700 font-medium">Logrado</td>
                      <td className="py-3 px-2 text-right text-slate-500">Adecuada</td>
                      <td className="py-3 pl-2 text-right text-slate-400">Breve</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="mt-5 pt-4 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>Autoevaluación · Coevaluación · Docente</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">11 / 12 pts (91.7%)</span>
              </div>
            </div>
          </div>
        </section>

        <section id="flujo" className="border-t border-slate-200 bg-white">
          <div id="instrumentos" className="max-w-6xl mx-auto px-6 py-12 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <p className="font-mono text-xs text-blue-700 font-semibold mb-2">01</p>
              <h3 className="font-display text-base font-semibold text-slate-900 mb-1.5">
                Creación asistida con IA
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Describe tu tema y nivel educativo para generar rúbricas, escalas estimativas o listas de cotejo totalmente editables.
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-blue-700 font-semibold mb-2">02</p>
              <h3 className="font-display text-base font-semibold text-slate-900 mb-1.5">
                Carga masiva de grupos
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Pega listas de alumnos directamente desde Excel, hojas de cálculo o texto para crear tus grupos en segundos.
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-blue-700 font-semibold mb-2">03</p>
              <h3 className="font-display text-base font-semibold text-slate-900 mb-1.5">
                Sesiones en línea por QR
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Comparte un código QR para que tus alumnos realicen autoevaluaciones y coevaluaciones desde cualquier dispositivo.
              </p>
            </div>
            <div>
              <p className="font-mono text-xs text-blue-700 font-semibold mb-2">04</p>
              <h3 className="font-display text-base font-semibold text-slate-900 mb-1.5">
                Reportes detallados
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Compara puntajes por criterio, detecta brechas entre autoevaluación y coevaluación, y exporta resultados a CSV o PDF.
              </p>
            </div>
          </div>
        </section>

        <section id="acceso-alumno" className="max-w-6xl mx-auto px-6 py-10">
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-start gap-3">
              <QrCode className="w-5 h-5 text-blue-700 mt-0.5 shrink-0" />
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  ¿Eres estudiante y tienes un código de sesión?
                </h3>
                <p className="text-sm text-slate-600 mt-0.5">
                  Escanea el código QR proyectado por tu docente o ingresa aquí el código o enlace de la sesión.
                </p>
              </div>
            </div>
            <form onSubmit={handleStudentCodeSubmit} className="flex items-center gap-2 shrink-0 w-full md:w-auto">
              <input
                type="text"
                value={sessionCode}
                onChange={(e) => setSessionCode(e.target.value)}
                placeholder="Ej. ses_AbC123..."
                className="flex-1 md:w-64 px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Abrir sesión
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
