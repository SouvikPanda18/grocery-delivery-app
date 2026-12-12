

import { Request, Response } from "express";
import { prisma } from "../config/prisma.js";
import { inngest } from "../inngest/index.js";
import Stripe from 'stripe'

//create order
//POST / api/orders
export const createOrder = async(req: Request , res: Response)=>{
    const {items, shippingAddress ,paymentMethod } = req.body;

    if(!items || items.length === 0){
        return res.status(400).json({message:"No order items"})
    }

    const productIds = items.map((i: any)=> i.product);
    const products = await prisma.product.findMany({where:{id:{in:productIds}}})

    const productMap : Record<string, (typeof products)[0]> = {}

    products.forEach((p: any)=>(productMap[p.id]= p))

    //check if product is in stock

    for(const item of items){
        const product = productMap[item.product]
        if(!product || (product.stock ?? 0) < item.quantity){
            return res.status(404).json({message: "PRODUCT OUT OF STOCK"})
        }
    }
    const orderItems = items.map((items : any)=>{
        const dbProduct = productMap[items.product];
        if(!dbProduct) throw new Error(`product ${items.product} not found`);
        return{
            product : dbProduct.id,
            name : dbProduct.name,
            image : dbProduct.image,
            price : dbProduct.price,
            quantity : items.quantity,
            unit : dbProduct.unit,
        }
    })

    const subtotal = orderItems.reduce((sum : number , item : any)=>
    sum + item.price * item.quantity , 0)
    const deliveryFee = subtotal > 29 ? 0 : 49;
    const tax = Math.round(subtotal * 0.08 * 100) / 100;
    const total = Math.round((subtotal + deliveryFee + tax)*100)/100;

    const order = await prisma.order.create({
        data:{
            userId: req.user!.id,
            items : orderItems,
            shippingAddress,
            paymentMethod,
            subtotal,
            tax,
            total,
            statusHistory: [{status: "Placed" , note: "Order placed succesfully" , timestamp : new Date()}]
        }
    })

    if(paymentMethod === "card"){
     

        const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string)


        const session = await stripe.checkout.sessions.create({
        success_url: `${req.headers.origin}/orders?clearCart=true`,
        cancel_url: `${req.headers.origin}/checkout`,
        line_items: [
        {
        price_data: {
            currency:"INR",
            product_data : {
                name: "Payment Groceries"
            },
            unit_amount : Math.round(total * 100)
        },
        quantity: 1,
    },
  ],
  mode: 'payment',
  metadata : {orderId : order.id}
   });
     return res.json({url : session.url})

    }
    res.json({order})

    //decrease stock

    for(const item of orderItems){
        await prisma.product.update({
            where : {id: item.product},
            data : {stock : {decrement : item.quantity}}
        })
    }

    //send stock update  event for each product in the order
    for(const item of orderItems){
        await inngest.send({name : "inventory/stock.updated" , data:{productIds : item.product}})
    }
    await inngest.send({name : "order/placed" , data: {orderId : order.id}})
}

//get user orders
//GET/api/orders

export const getUserOrder = async(req: Request , res: Response)=>{
   const {status} = req.query;

   const where: any = {
    userId : req.user!.id,
    NOT : [{paymentMethod : "card" , isPaid : false}]
   }

   if(status && status !== "all"){
    where.status = status;
   }

   const orders = await prisma.order.findMany({
    where,
    include:{deliveryPartner: {select: {name : true , phone : true}}},
    orderBy : {createdAt : "desc"},
   })
   res.json({orders})
}

//Get single order
//GET/API/ORDERS/:ID

export const getOrder = async(req: Request , res: Response)=>{
     const order = await prisma.order.findFirst({
        where : {id : req.params.id as string , userId: req.user!.id},
        include : {deliveryPartner : {select : {
        name : true, phone : true, avatar: true, vehicleType:true
        }}}
     })
     if(!order){
        return res.status(404).json({message:"Order not found"});
     }
     res.json({order})
}

//update order status(admin)
//PUT/api/orders/:id/status

export const updateOrderStatus = async(req: Request , res: Response)=>{
    const {status , note} = req.body;
    const order = await prisma.order.findUnique({where : {id: req.params.id as string}})

    if(!order){
        return res.status(404).json({message : "Order not found"})
    }

    const history = (Array.isArray(order.statusHistory) ? order.statusHistory : []) as any[];

    history.push({status, note: note || `Order ${status.toLowerCase()}` , 
    timeStamp : new Date()})

    const updateOrder = await prisma.order.update({
        where : {id: req.params.id as string},
        data : {status , statusHistory: history}
    })
    res.json({order:updateOrder})
}

//get all order(admin)
//GET/api/orders/all

export const getAllOrders = async(req: Request , res: Response)=>{
    const orders = await prisma.order.findMany({
        where:{NOT : [{paymentMethod : "card" , isPaid:false}]},
        include:{user : {select : {name : true , email:true}},
        deliveryPartner : {select : {name:true , phone:true , email:true}}
    },
    orderBy: {createdAt: "desc"},
    })
    res.json({orders})
}

//Get order location
//GET /api/orders/:id/loacation

export const getOrderLocation = async(req: Request , res: Response)=>{
  const order = await prisma.order.findFirst({
    where: {id : req.params.id as string, userId: req.user!.id},
    select : {liveLocation : true , status:true}
  }
  )
  if(!order) return res.status(404).json({message : "Order not found"});
  res.json({liveLocation : order.liveLocation, status:order.status})
}