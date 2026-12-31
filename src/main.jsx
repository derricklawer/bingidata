import '@fontsource-variable/onest'
import './index.css'
import { Component } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
// If a page breaks, people see a way back instead of a white screen.
class Guard extends Component {
  state = {}
  static getDerivedStateFromError() { return { bad: true } }
  render() { return this.state.bad ? <main><h1>Something went wrong</h1><p>Your orders and money are safe.</p><button className="main" onClick={() => location.reload()}>Open the app again</button></main> : this.props.children }
}
createRoot(document.getElementById('root')).render(<Guard><App /></Guard>)
if (import.meta.env.PROD && import.meta.env.MODE !== 'demo') navigator.serviceWorker?.register('/sw.js')
