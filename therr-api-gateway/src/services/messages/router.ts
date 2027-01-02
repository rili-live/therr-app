import express from 'express';
import * as globalConfig from '../../../../global-config';
import handleServiceRequest from '../../middleware/handleServiceRequest';
import { validate } from '../../validation';
import {
    createDirectMessageValidation,
    reportDirectMessageValidation,
    setDirectMessageReactionValidation,
} from './validation/directMessages';
import { createForumMessageValidation, reportForumMessageValidation } from './validation/forumMessages';
import {
    createActivityValidation,
    createForumValidation,
    markForumReadValidation,
    reportForumValidation,
    searchForumsValidation,
    updateForumValidation,
} from './validation/forums';
import authenticateOptional from '../../middleware/authenticateOptional';
import checkResources from '../../middleware/checkResources';

const messagesServiceRouter = express.Router();

// Logging
messagesServiceRouter.post('/app-logs', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'post',
}));

// Messages
messagesServiceRouter.post('/direct-messages', createDirectMessageValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'post',
}));

messagesServiceRouter.get('/direct-messages', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'get',
}));

messagesServiceRouter.get('/direct-messages/me', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'get',
}));

messagesServiceRouter.put('/direct-messages/:directMessageId/reaction', setDirectMessageReactionValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'put',
}));

messagesServiceRouter.post('/direct-messages/:directMessageId/report', reportDirectMessageValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'post',
}));

// Forum Messages
messagesServiceRouter.post('/forums-messages', createForumMessageValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'post',
}));

messagesServiceRouter.get('/forums-messages/:forumId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'get',
}));

messagesServiceRouter.post('/forums-messages/:forumMessageId/report', reportForumMessageValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'post',
}));

// Forums
//
// Literal '/forums/<name>' routes must precede 'GET /forums/:forumId' -- it is a
// same-method sibling of the same shape and matches them first.
messagesServiceRouter.get('/forums/categories', validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'get',
}));

messagesServiceRouter.get('/forums/:forumId', authenticateOptional, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'get',
}));

messagesServiceRouter.post('/forums', createForumValidation, validate, checkResources('createGroup'), handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'post',
}));

messagesServiceRouter.post('/forums/activities', createActivityValidation, validate, checkResources('createActivity'), handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'post',
}));

messagesServiceRouter.post('/forums/search', authenticateOptional, searchForumsValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'post',
}));

messagesServiceRouter.put('/forums/:forumId/read', markForumReadValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'put',
}));

messagesServiceRouter.post('/forums/:forumId/report', reportForumValidation, validate, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'post',
}));

messagesServiceRouter.put('/forums/:forumId', updateForumValidation, handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'put',
}));

// archive forum
messagesServiceRouter.delete('/forums/:forumId', handleServiceRequest({
    basePath: `${globalConfig[process.env.NODE_ENV].baseMessagesServiceRoute}`,
    method: 'delete',
}));

export default messagesServiceRouter;
