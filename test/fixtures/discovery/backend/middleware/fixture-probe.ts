import { defineEventHandler, getRequestURL } from 'h3'

export default defineEventHandler((event) => {
  if (getRequestURL(event).pathname === '/api/service-state') {
    event.context.fixtureProbe = readFixtureDatabase()
  }
})
