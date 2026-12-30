import { z } from 'zod'

export const IsoDateTime = z.string().datetime({ offset: true })
