import * as express from 'express';
import handleBouncedEmail from '../handlers/emailBounces';
// import {
//     verifyEmail,
// } from '../handlers/email';

const router = express.Router();

// For dev testing only
// router.get('/', (req, res) => {
//     sendVerificationEmail({
//         toAddresses: ['ughxyihcuvcyc@gmail.com'],
//         agencyDomainName: 'therr.com',
//     }, {
//         name: 'Zack',
//         verificationCodeToken: 'foo',
//     })
//         .then(() => res.status(200).send({ message: 'New verification E-mail sent' }));
// });

router.post('/bounced', handleBouncedEmail);

export default router;
