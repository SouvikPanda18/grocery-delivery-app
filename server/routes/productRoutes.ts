import express from "express";
import { createProduct, deleteProduct, getFlashDeals, getProduct, getProducts, updateProduct } from "../controllers/productController.js";
import auth from "../middleware/auth.js";
import admin from "../middleware/admin.js";

const productRouter = express.Router();

productRouter.get("/flash-deals" , getFlashDeals);
productRouter.get("/" , getProduct);
productRouter.get("/:id" , getProducts)
productRouter.post("/" ,auth,admin, createProduct)
productRouter.put("/:id" ,auth,admin, updateProduct);
productRouter.delete("/:id" ,auth,admin, deleteProduct);

export default productRouter;