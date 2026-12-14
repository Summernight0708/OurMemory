import { randomBytes } from 'node:crypto'
import { hashPassword } from '../server/auth.mjs'

for (const [slot, username] of [['A', 'memory-a'], ['B', 'memory-b']]) {
  const password = randomBytes(18).toString('base64url')
  console.log('账号 ' + slot + ' 的登录密码（单独保存） ' + password)
  console.log('OURMEMORY_USER_' + slot + '=' + username)
  console.log('OURMEMORY_PASSWORD_HASH_' + slot + '=' + await hashPassword(password))
}
