import express from "express";
import auth from "../middleware/auth.js";
import admin from "../middleware/admin.js";
import { assignDeliveryPartner, createDeliveryPartner, getAdminStats, getDeliveryPartners, updateDeliveryPartners } from "../controllers/adminController.js";




const adminRouter = express.Router();

adminRouter.get('/stats' , auth , admin , getAdminStats)
adminRouter.get('/delivery-partners' , auth , admin , getDeliveryPartners)
adminRouter.post('/delivery-partners' , auth , admin , createDeliveryPartner)
adminRouter.post('/delivery-partners/:id' , auth , admin , updateDeliveryPartners)
adminRouter.post('/orders/:id/assign' , auth , admin , assignDeliveryPartner)

export default adminRouter;