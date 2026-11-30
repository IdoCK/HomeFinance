export function RouteError() {
  return <main className="calm-main"><div className="calm-surface" role="alert"><h1>This view could not open.</h1><p>Your recorded information is still saved. Reload to try again.</p><button className="calm-button" onClick={() => window.location.reload()}>Reload app</button></div></main>;
}
